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
  CREATE TABLE IF NOT EXISTS board_meta (key text PRIMARY KEY);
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

async function initialize(db) {
  await transaction(db, async client => {
    await client.query("SELECT pg_advisory_xact_lock(1932708)");
    await client.query(schema);
  });
  if (process.env.BOARD_SEED_JSON) await importBoard(db, JSON.parse(process.env.BOARD_SEED_JSON));
  if (process.env.BOARD_MEMBERS_JSON) await provisionMembers(db, JSON.parse(process.env.BOARD_MEMBERS_JSON));
}

export async function closeDatabase() {
  await pool?.end();
}
