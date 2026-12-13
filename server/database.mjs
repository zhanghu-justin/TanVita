import { seedItinerary } from "./itinerary.mjs";
import { seedPublicity } from "./publicity.mjs";
import { seedPlanningAttachments } from "./attachments.mjs";
import { randomBytes, randomUUID, scryptSync } from "node:crypto";
import pg from "pg";

const schema = `
  CREATE TABLE IF NOT EXISTS members (
    id text PRIMARY KEY, name text NOT NULL, "group" text NOT NULL, role text, position integer NOT NULL
  );
  CREATE TABLE IF NOT EXISTS tasks (
    id text PRIMARY KEY, title text NOT NULL, detail text NOT NULL, due text NOT NULL, position integer NOT NULL
  );
  CREATE TABLE IF NOT EXISTS completions (
    task_id text REFERENCES tasks ON DELETE CASCADE, member_id text REFERENCES members ON DELETE CASCADE,
    PRIMARY KEY (task_id, member_id)
  );
  CREATE TABLE IF NOT EXISTS accounts (
    email text PRIMARY KEY, member_id text UNIQUE REFERENCES members ON DELETE CASCADE,
    role text NOT NULL CHECK (role IN ('member', 'editor', 'owner')), password_hash text NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash text PRIMARY KEY, email text NOT NULL REFERENCES accounts ON DELETE CASCADE, expires_at timestamptz NOT NULL
  );
  CREATE TABLE IF NOT EXISTS login_limits (
    key text PRIMARY KEY, attempts integer NOT NULL, expires_at timestamptz NOT NULL
  );
  CREATE TABLE IF NOT EXISTS task_attachments (
    id text PRIMARY KEY, task_id text NOT NULL REFERENCES tasks ON DELETE CASCADE,
    filename text NOT NULL, content bytea NOT NULL, UNIQUE(task_id, filename)
  );
  CREATE TABLE IF NOT EXISTS board_meta (key text PRIMARY KEY);
  ALTER TABLE tasks ADD COLUMN IF NOT EXISTS workstream text NOT NULL DEFAULT 'visa';
  ALTER TABLE tasks ADD COLUMN IF NOT EXISTS shared_done boolean NOT NULL DEFAULT false;
  ALTER TABLE tasks ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 0;
`;

let pool;
let initialization;

export async function transaction(db, callback) {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await callback(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function importBoard(db, snapshot) {
  const { members, tasks, completions } = snapshot;
  if (![members, tasks, completions].every(Array.isArray) || !members.length || !tasks.length) {
    throw new Error("Invalid board snapshot");
  }
  return transaction(db, async client => {
    const claimed = await client.query("INSERT INTO board_meta VALUES ('board-imported') ON CONFLICT DO NOTHING");
    if (!claimed.rowCount) return false;
    for (const [position, person] of members.entries()) {
      await client.query('INSERT INTO members (id, name, "group", role, position) VALUES ($1,$2,$3,$4,$5)',
        [person.id, person.name, person.group, person.role ?? null, position]);
    }
    for (const [position, task] of tasks.entries()) {
      await client.query("INSERT INTO tasks (id, title, detail, due, position) VALUES ($1,$2,$3,$4,$5)",
        [task.id, task.title, task.detail ?? "", task.due ?? "", position]);
    }
    for (const row of completions) {
      await client.query("INSERT INTO completions VALUES ($1,$2) ON CONFLICT DO NOTHING", [row.task_id, row.member_id]);
    }
    return true;
  });
}

async function provisionMembers(db, roster) {
  if (!Array.isArray(roster) || !roster.length) throw new Error("Invalid member account import");
  const names = new Set();
  const emails = new Set();
  const adminEmail = process.env.BOARD_ADMIN_EMAIL?.trim().toLowerCase();
  for (const { name, email } of roster) {
    if (typeof name !== "string" || name !== name.trim().normalize("NFC") || !name ||
        typeof email !== "string" || email !== email.toLowerCase() || email === adminEmail ||
        email.length > 128 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        names.has(name) || emails.has(email)) {
      throw new Error("Invalid or duplicate member account");
    }
    names.add(name);
    emails.add(email);
  }
  await transaction(db, async client => {
    const claimed = await client.query("INSERT INTO board_meta VALUES ('named-accounts-imported') ON CONFLICT DO NOTHING");
    if (!claimed.rowCount) return;
    for (const { name, email } of roster) {
      const existingMembers = (await client.query("SELECT id FROM members WHERE name=$1 FOR UPDATE", [name])).rows;
      if (existingMembers.length > 1) throw new Error("Duplicate member name");
      const memberId = existingMembers[0]?.id ?? randomUUID();
      if (!existingMembers.length) {
        await client.query(`INSERT INTO members (id, name, "group", position)
          SELECT $1, $2, '队伍成员', COALESCE(MAX(position) + 1, 0) FROM members`, [memberId, name]);
      }
      const previous = (await client.query("SELECT email, role FROM accounts WHERE member_id=$1 FOR UPDATE", [memberId])).rows[0];
      if (previous && previous.email !== email) await client.query("DELETE FROM accounts WHERE email=$1", [previous.email]);
      const salt = randomBytes(16).toString("hex");
      const passwordHash = salt + ":" + scryptSync(email, salt, 64).toString("hex");
      await client.query(`INSERT INTO accounts (email, member_id, role, password_hash) VALUES ($1,$2,$3,$4)
        ON CONFLICT (member_id) DO UPDATE SET password_hash=excluded.password_hash`,
      [email, memberId, previous?.role ?? "member", passwordHash]);
      await client.query("DELETE FROM sessions WHERE email=$1", [email]);
    }
  });
}

export async function database() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is missing");
  pool ??= new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 4, connectionTimeoutMillis: 8000 });
  if (!pool.listenerCount("error")) pool.on("error", onIdleError);
  initialization ??= initialize(pool).catch(error => {
    initialization = undefined;
    throw error;
  });
  await initialization;
  return pool;
}

function onIdleError() {
  console.error("A database connection closed unexpectedly.");
}

const taskNotices = [
  [
    "application",
    "【已确认酒店｜申请表请使用以下资料】\n我们已选定兼顾地理位置、住宿条件和性价比的酒店。大家可以用下列酒店全称、地址和电话填写申请表。Word 指南里之前列出的酒店是暂定信息，酒店栏请以这里为准。\n\n荷兰｜1 月 23 日至 1 月 28 日\n莱顿城际酒店（IntercityHotel Leiden）\n地址 Ballonstraat 6, 2312 LJ Leiden, Netherlands\n电话 +31-717920800\n\n比利时｜1 月 28 日至 2 月 2 日\n查曼德酒店（Hotel Chamade）\n地址 Kon. Elisabethlaan 3, 9000 根特, 比利时\n电话 +32-92201515"
  ],
  [
    "funds",
    "【资金证明｜翻译说明】\n父母出资：父母的在职证明需要中英双语。银行流水之类的材料无需翻译。\n本人出资：收入来源说明书需要中英双语。"
  ]
];

async function addTaskNotices(client) {
  const claimed = await client.query("INSERT INTO board_meta SELECT 'task-notices-hotel-and-funds' WHERE EXISTS (SELECT 1 FROM tasks WHERE id IN ('application', 'funds')) ON CONFLICT DO NOTHING");
  if (!claimed.rowCount) return;
  for (const [id, notice] of taskNotices) {
    await client.query(`UPDATE tasks SET detail = concat_ws(E'\\n\\n', $2::text, NULLIF(
      CASE WHEN id = 'funds' AND starts_with(detail, '准备中英文材料。' || chr(10))
        THEN substring(detail FROM length('准备中英文材料。') + 2)
        ELSE detail END, '')) WHERE id=$1`, [id, notice]);
  }
}

async function addFilingTasks(client) {
  const claimed = await client.query("INSERT INTO board_meta SELECT 'filing-materials' WHERE EXISTS (SELECT 1 FROM tasks WHERE id = 'hukou') ON CONFLICT DO NOTHING");
  if (!claimed.rowCount) return;

  const hukou = "【借阅户口卡流程】\n用微信扫描附件 1 的二维码，进入集体户口服务系统，在「在校用户」界面通过「统一身份认证」登录，再到「办事服务」→「借用户口卡」填写申请。\n\n预约当天，请持校内 IC 卡到后勤综合服务平台集体户口窗口借用。地点是中央主楼北侧的师生综合服务大厅，窗口服务区 D4、D5。见附件 2 的位置图。\n\n工作日开放时间为 8:00–12:00、13:00–17:00。寒暑假时间见附件 2。咨询电话 62793001 转集体户口。线上咨询请在「集体户口服务系统 → 办事服务 → 有问必答」提交。";
  await client.query("UPDATE tasks SET detail = concat_ws(E'\\n\\n', $1::text, NULLIF(detail,'')) WHERE id = 'hukou'", [hukou]);
  for (const [id, title] of [["travel-plan", "旅游计划表"], ["insurance", "保险"], ["visa-filing", "递签"]]) {
    await client.query(`INSERT INTO tasks (id, title, detail, due, position)
      SELECT $1, $2, '', '', COALESCE(MAX(position) + 1, 0) FROM tasks ON CONFLICT DO NOTHING`, [id, title]);
  }
}

async function rotateMemberPins(db, roster, rotationKey = 'member-pin-rotation') {
  if (!Array.isArray(roster) || !roster.length) throw new Error("Invalid member password import");
  const names = new Set();
  for (const { name, passwordHash } of roster) {
    if (typeof name !== "string" || !name || names.has(name) ||
        typeof passwordHash !== "string" || !/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(passwordHash)) {
      throw new Error("Invalid or duplicate member password record");
    }
    names.add(name);
  }
  await transaction(db, async client => {
    const claimed = await client.query("INSERT INTO board_meta VALUES ($1) ON CONFLICT DO NOTHING", [rotationKey]);
    if (!claimed.rowCount) return;
    for (const { name, passwordHash } of roster) {
      const changed = await client.query(`
        UPDATE accounts SET password_hash=$2 FROM members
        WHERE accounts.member_id=members.id AND members.name=$1 AND accounts.role IN ('member','editor')
        RETURNING accounts.email
      `, [name, passwordHash]);
      if (changed.rowCount !== 1) throw new Error("Member account does not match password import");
      await client.query("DELETE FROM sessions WHERE email=$1", [changed.rows[0].email]);
    }
  });
}

async function provisionTeacher(client) {
  const passwordHash = process.env.BOARD_TEACHER_PASSWORD_HASH?.trim();
  if (!passwordHash) return;
  if (!/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(passwordHash)) throw new Error("Invalid teacher password hash");
  await client.query(`INSERT INTO members (id,name,"group",position)
    VALUES ('teacher-ma-kai','马恺','带队老师',-1) ON CONFLICT (id) DO NOTHING`);
  await client.query(`INSERT INTO accounts (email,member_id,role,password_hash)
    VALUES ('teacher-ma-kai@tanvita.invalid','teacher-ma-kai','member',$1)
    ON CONFLICT (member_id) DO NOTHING`, [passwordHash]);
}

async function removeAccidentalTask(client) {
  const removed = await client.query(`DELETE FROM tasks WHERE workstream='visa' AND title='1'
    AND NOT EXISTS (SELECT 1 FROM board_meta WHERE key='removed-accidental-visa-task-1')
    AND (SELECT COUNT(*) FROM tasks WHERE workstream='visa' AND title='1') = 1
    AND NOT EXISTS (SELECT 1 FROM completions WHERE task_id=tasks.id)
    AND NOT EXISTS (SELECT 1 FROM task_attachments WHERE task_id=tasks.id)`);
  if (removed.rowCount) await client.query("INSERT INTO board_meta VALUES ('removed-accidental-visa-task-1') ON CONFLICT DO NOTHING");
}

async function initialize(db) {
  await transaction(db, async client => {
    await client.query("SELECT pg_advisory_xact_lock(1932708)");
    await client.query(schema);
    await seedItinerary(client);
    await seedPublicity(client);
    await seedPlanningAttachments(client);
  });
  if (process.env.BOARD_SEED_JSON) await importBoard(db, JSON.parse(process.env.BOARD_SEED_JSON));
  await transaction(db, addTaskNotices);
  await transaction(db, addFilingTasks);
  await transaction(db, removeAccidentalTask);
  if (process.env.BOARD_MEMBERS_JSON) await provisionMembers(db, JSON.parse(process.env.BOARD_MEMBERS_JSON));
  await db.query('UPDATE members SET "group"=$1 WHERE name=$2 AND "group"<>$1', ["队长与外联", "邵千惠"]);
  await db.query("UPDATE members SET position=(SELECT position FROM members WHERE name=$2 ORDER BY id LIMIT 1) WHERE name=$1 AND EXISTS (SELECT 1 FROM members WHERE name=$2) AND position IS DISTINCT FROM (SELECT position FROM members WHERE name=$2 ORDER BY id LIMIT 1)", ["邵千惠", "包斯佳"]);
  await transaction(db, provisionTeacher);
  if (process.env.BOARD_MEMBER_PIN_HASHES_JSON) await rotateMemberPins(db, JSON.parse(process.env.BOARD_MEMBER_PIN_HASHES_JSON));
  if (process.env.BOARD_MEMBER_PIN_CORRECTIONS_JSON) {
    const { key, accounts } = JSON.parse(process.env.BOARD_MEMBER_PIN_CORRECTIONS_JSON);
    if (typeof key !== "string" || !/^[a-z0-9-]{1,64}$/.test(key)) throw new Error("Invalid password correction key");
    await rotateMemberPins(db, accounts, "member-pin-correction:" + key);
  }
}

export async function closeDatabase() {
  await pool?.end();
}
