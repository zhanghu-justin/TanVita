import { downloadAttachment, uploadAttachment } from "./attachments.mjs";
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { database, transaction } from "./database.mjs";

const derive = promisify(scrypt);
const sessionCookie = "tanvita_session";
const sessionAge = 7 * 24 * 60 * 60;
const idPattern = /^[a-zA-Z0-9_-]{1,100}$/;

const digest = value => createHash("sha256").update(value).digest("hex");
const emailOf = value => typeof value === "string" ? value.trim().toLowerCase() : "";
const isEmail = email => email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
const validPassword = (value, min = 14) => typeof value === "string" && value.length >= min && value.length <= 128;

function json(value, status = 200, cookie) {
  const headers = { "Cache-Control": "no-store" };
  if (cookie) headers["Set-Cookie"] = cookie;
  return Response.json(value, { status, headers });
}

const fail = (error, status) => json({ error }, status);
const unavailable = () => fail("暂时无法连接到看板，请稍后重试。", 503);

async function passwordHash(password) {
  const salt = randomBytes(16).toString("hex");
  return salt + ":" + (await derive(password, salt, 64)).toString("hex");
}

async function verifyPassword(password, stored) {
  const [salt, hash] = stored?.split(":") ?? [];
  const candidate = await derive(password, salt || "tanvita-invalid-account", 64);
  return Boolean(hash && timingSafeEqual(candidate, Buffer.from(hash, "hex")));
}

function cookieFor(token, age, secure) {
  return sessionCookie + "=" + token + "; HttpOnly; SameSite=Lax; Path=/; Max-Age=" + age +
    (secure ? "; Secure" : "");
}

function tokenFor(request) {
  return /(?:^|;\s*)tanvita_session=([a-f0-9]{64})(?:;|$)/.exec(request.headers.get("cookie") ?? "")?.[1];
}

async function login(db, body, secure, adminEmail, adminPassword) {
  const identifier = typeof body.identifier === "string" ? body.identifier.trim().normalize("NFC") : "";
  const password = body.password;
  if (!identifier || identifier.length > 254 || !validPassword(password, 1)) return fail("姓名、邮箱或密码错误。", 401);

  const limits = await db.query(`
    INSERT INTO login_limits (key, attempts, expires_at)
      VALUES ('global', 1, now() + interval '1 minute'), ($1, 1, now() + interval '15 minutes')
      ON CONFLICT (key) DO UPDATE SET
        attempts = CASE WHEN login_limits.expires_at <= now() THEN 1 ELSE login_limits.attempts + 1 END,
        expires_at = CASE WHEN login_limits.expires_at <= now() THEN excluded.expires_at ELSE login_limits.expires_at END
      RETURNING key, attempts
  `, [digest(identifier.toLowerCase())]);
  if (limits.rows.some(row => row.attempts > (row.key === "global" ? 100 : 8))) {
    return fail("登录尝试过多，请稍后重试。", 429);
  }
  await db.query("DELETE FROM login_limits WHERE expires_at < now()");
  const owner = emailOf(identifier) === adminEmail && validPassword(adminPassword, 20);
  const matches = owner ? [] : (await db.query(
    "SELECT accounts.email, password_hash FROM accounts JOIN members ON members.id = accounts.member_id WHERE members.name = $1",
    [identifier],
  )).rows;
  const account = matches.length === 1 ? matches[0] : undefined;
  const email = owner ? adminEmail : account?.email;
  const authorized = owner
    ? timingSafeEqual(Buffer.from(digest(password), "hex"), Buffer.from(digest(adminPassword), "hex"))
    : await verifyPassword(password, account?.role === "owner" ? undefined : account?.password_hash);
  if (!authorized) return fail("姓名、邮箱或密码错误。", 401);
  const token = randomBytes(32).toString("hex");
  await transaction(db, async client => {
    if (owner) {
      await client.query(`INSERT INTO accounts VALUES ($1, NULL, 'owner', '')
        ON CONFLICT(email) DO UPDATE SET role = 'owner', member_id = NULL, password_hash = ''`, [email]);
    } else {
      const current = await client.query("SELECT password_hash FROM accounts WHERE email = $1 FOR UPDATE", [email]);
      if (current.rows[0]?.password_hash !== account.password_hash) throw new Error("Account changed");
    }
    await client.query("DELETE FROM login_limits WHERE key = $1", [digest(identifier.toLowerCase())]);
    await client.query("DELETE FROM sessions WHERE expires_at <= now()");
    await client.query("INSERT INTO sessions VALUES ($1,$2,now() + $3 * interval '1 second')",
      [digest(token), email, sessionAge]);
  });
  return json({ ok: true }, 200, cookieFor(token, sessionAge, secure));
}

async function currentUser(db, token, adminEmail, adminPassword) {
  if (!token) return undefined;
  const user = (await db.query(`SELECT accounts.email, role, member_id AS "memberId"
    FROM sessions JOIN accounts USING (email) WHERE token_hash = $1 AND expires_at > now()`, [digest(token)])).rows[0];
  if (user?.role === "owner" && (user.email !== adminEmail || !validPassword(adminPassword, 20))) return undefined;
  return user;
}

async function readBoard(db, user) {
  return transaction(db, async client => {
    await client.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const members = (await client.query('SELECT id, name, "group", role FROM members ORDER BY position, (name = $1), id', ["邵千惠"])).rows;
    const tasks = (await client.query("SELECT id, title, detail, due, workstream, shared_done, revision FROM tasks ORDER BY (id = 'visa-filing'), position, id")).rows;
    const completions = (await client.query("SELECT task_id, member_id FROM completions ORDER BY task_id, member_id")).rows;
    const attachments = (await client.query("SELECT id, task_id, filename FROM task_attachments ORDER BY filename, id")).rows;
    for (const task of tasks) task.attachments = attachments.filter(item => item.task_id === task.id);
    return json({ user: { role: user.role, memberId: user.memberId }, members, tasks, completions });
  });
}

const collaborativeSections = ["outreach", "research", "publicity"];

async function taskWorkstream(db, id) {
  return (await db.query("SELECT workstream FROM tasks WHERE id=$1", [id])).rows[0]?.workstream;
}

async function writeSharedCompletion(db, body) {
  const { taskId, done } = body;
  if (typeof taskId !== "string" || !idPattern.test(taskId) || typeof done !== "boolean") {
    return fail("请检查任务和完成状态。", 400);
  }
  const result = await db.query(`UPDATE tasks SET shared_done=$2
    WHERE id=$1 AND workstream = ANY($3::text[])`, [taskId, done, collaborativeSections]);
  return result.rowCount ? json({ ok: true }) : fail("找不到可协作勾选的任务。", 404);
}

async function writeCompletion(db, user, body) {
  const { taskId, memberId, done } = body;
  if (typeof taskId !== "string" || !idPattern.test(taskId) ||
      typeof memberId !== "string" || !idPattern.test(memberId) || typeof done !== "boolean") {
    return fail("请检查任务和成员。", 400);
  }
  if (user.role === "member" && user.memberId !== memberId) return fail("只能更新自己的完成状态。", 403);
  if (await taskWorkstream(db, taskId) !== "visa") return fail("签证任务不存在。", 404);
  if (done) {
    try {
      await db.query("INSERT INTO completions VALUES ($1,$2) ON CONFLICT DO NOTHING", [taskId, memberId]);
    } catch (error) {
      if (error.code === "23503") return fail("任务或队员不存在。", 404);
      throw error;
    }
  } else {
    await db.query("DELETE FROM completions WHERE task_id = $1 AND member_id = $2", [taskId, memberId]);
  }
  return json({ ok: true });
}

async function writeTask(db, user, body) {
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const detail = typeof body.detail === "string" ? body.detail.trim() : "";
  const due = body.due ?? "";
  const validDate = due === "" || (typeof due === "string" && /^\d{4}-\d{2}-\d{2}$/.test(due) &&
    Number.isFinite(Date.parse(due)) && new Date(due).toISOString().slice(0, 10) === due);
  if (!title || title.length > 80 || detail.length > 2500 || !validDate) return fail("请检查任务名称、字数与日期。", 400);
  if (body.id !== undefined) {
    if (typeof body.id !== "string" || !idPattern.test(body.id)) return fail("任务编号无效。", 400);
    const section = await taskWorkstream(db, body.id);
    if (!section) return fail("任务不存在。", 404);
    const collaborative = collaborativeSections.includes(section);
    if (user.role === "member" && !collaborative) return fail("你的账号没有编辑该任务的权限。", 403);
    if (collaborative && (!Number.isInteger(body.revision) || body.revision < 0 || body.revision > 2147483646)) {
      return fail("请重新打开任务后再编辑。", 400);
    }
    const result = await db.query(`UPDATE tasks SET title=$1, detail=$2, due=$3, revision=revision+1
      WHERE id=$4 AND ($5::integer IS NULL OR revision=$5)`,
    [title, detail, due, body.id, collaborative ? body.revision : null]);
    return result.rowCount ? json({ ok: true, id: body.id }) : fail("其他队员已更新此任务，请重新打开后合并修改。", 409);
  }
  if (user.role === "member") return fail("你的账号没有创建签证任务的权限。", 403);
  const id = randomUUID();
  await db.query(`INSERT INTO tasks (id,title,detail,due,position) SELECT $1,$2,$3,$4,COALESCE(MAX(position) + 1, 0) FROM tasks WHERE workstream = 'visa'`,
    [id, title, detail, due]);
  return json({ ok: true, id }, 201);
}

async function writePermission(db, body, adminEmail) {
  const { memberId, role, password } = body;
  if (typeof memberId !== "string" || !idPattern.test(memberId)) return fail("请选择队员。", 400);
  if (role === "none") {
    await db.query("DELETE FROM accounts WHERE member_id=$1", [memberId]);
    return json({ ok: true });
  }
  const email = emailOf(body.email);
  if (!isEmail(email) || email === adminEmail || !["member", "editor"].includes(role)) {
    return fail("请输入队员的邮箱并选择权限。", 400);
  }
  if (password && !validPassword(password)) return fail("密码长度须为 14 至 128 位。", 400);
  const replacement = password ? await passwordHash(password) : undefined;
  try {
    return await transaction(db, async client => {
      const member = await client.query("SELECT id FROM members WHERE id=$1 FOR UPDATE", [memberId]);
      if (!member.rowCount) return fail("队员不存在。", 404);
      const existing = (await client.query("SELECT email, password_hash FROM accounts WHERE member_id=$1", [memberId])).rows[0];
      if (!replacement && existing?.email !== email) return fail("首次授权或更换邮箱时，请设置密码。", 400);
      if (existing?.email !== email && existing) await client.query("DELETE FROM accounts WHERE email=$1", [existing.email]);
      await client.query(`INSERT INTO accounts VALUES ($1,$2,$3,$4)
        ON CONFLICT (member_id) DO UPDATE SET role=excluded.role, password_hash=excluded.password_hash`,
      [email, memberId, role, replacement ?? existing.password_hash]);
      if (replacement) await client.query("DELETE FROM sessions WHERE email=$1", [email]);
      return json({ ok: true });
    });
  } catch (error) {
    if (error.code === "23505") return fail("这个邮箱已关联其他账号。", 409);
    throw error;
  }
}

export async function handle(request) {
  const url = new URL(request.url);
  const action = url.pathname.split("/").at(-1);
  const post = request.method === "POST";
  const origin = new URL(process.env.RENDER_EXTERNAL_URL ?? url.origin).origin;
  const secure = origin.startsWith("https:");
  const token = tokenFor(request);
  const adminEmail = emailOf(process.env.BOARD_ADMIN_EMAIL);
  const adminPassword = process.env.BOARD_ADMIN_PASSWORD;
  let body;
  if (post && request.headers.get("origin") !== origin) return fail("请从看板页面提交更改。", 403);
  if (post && action !== "attachment") {
    if (!request.headers.get("content-type")?.startsWith("application/json")) {
      return fail("请从看板页面提交更改。", 403);
    }
    try {
      const input = await request.text();
      if (input.length > 15000) return fail("内容过长。", 413);
      body = JSON.parse(input);
      if (!body || typeof body !== "object" || Array.isArray(body)) return fail("提交的数据格式有误。", 400);
    } catch {
      return fail("提交的数据格式有误。", 400);
    }
  }
  if (!token && !(post && action === "login")) return fail("请先登录 TanVita。", 401);
  if (!process.env.DATABASE_URL || !isEmail(adminEmail) || !validPassword(adminPassword, 20)) {
    return fail("看板正在配置，请联系管理员。", 503);
  }
  try {
    const db = await database();
    if (post && action === "login") return await login(db, body, secure, adminEmail, adminPassword);
    if (post && action === "logout") {
      await db.query("DELETE FROM sessions WHERE token_hash=$1", [digest(token)]);
      return json({ ok: true }, 200, cookieFor("", 0, secure));
    }
    const user = await currentUser(db, token, adminEmail, adminPassword);
    if (!user) return fail("请先登录 TanVita。", 401);
    if (action === "attachment") {
      if (!post) return await downloadAttachment(db, url.searchParams.get("id"), url.searchParams.get("view") === "1");
      const section = await taskWorkstream(db, url.searchParams.get("task"));
      if (!section) return fail("任务不存在。", 404);
      const collaborative = collaborativeSections.includes(section);
      if (user.role === "member" && !collaborative) return fail("你的账号没有上传附件的权限。", 403);
      return await uploadAttachment(db, request, url.searchParams, !collaborative);
    }
    if (!post && action === "board") return await readBoard(db, user);
    if (action === "permissions" && user.role === "owner") {
      if (post) return await writePermission(db, body, adminEmail);
      return json((await db.query("SELECT email, member_id, role FROM accounts WHERE member_id IS NOT NULL")).rows);
    }
    if (post && action === "completion") return await writeCompletion(db, user, body);
    if (post && action === "shared-completion") return await writeSharedCompletion(db, body);
    if (post && action === "task") return await writeTask(db, user, body);
    return fail("你的账号没有此项权限。", 403);
  } catch (error) {
    console.error("Board request failed", action, error.code ?? error.name);
    return unavailable();
  }
}
