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
}

export async function closeDatabase() {
  await pool?.end();
}
