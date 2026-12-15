import pg from "pg";
import { lastDays, streakEnding } from "./dates.js";

const { Pool } = pg;

let pool;

export function poolConfig(connectionString) {
  const url = new URL(connectionString);
  const host = url.hostname;
  const local = host === "localhost" || host === "127.0.0.1" || host === "";
  const sslmode = url.searchParams.get("sslmode");
  if (local || sslmode === "disable") return { connectionString, ssl: false };
  if (sslmode === "no-verify") {
    return { connectionString, ssl: { rejectUnauthorized: false } };
  }
  return { connectionString, ssl: { rejectUnauthorized: true } };
}

/** Postgres URL only. Empty, blank, or non-Postgres values are refused. */
export function databaseUrl(env = process.env) {
  const value = typeof env.DATABASE_URL === "string" ? env.DATABASE_URL.trim() : "";
  if (!value) return "";
  let protocol = "";
  try {
    protocol = new URL(value).protocol;
  } catch {
    return "";
  }
  if (protocol !== "postgres:" && protocol !== "postgresql:") return "";
  return value;
}

export function getPool() {
  const connectionString = databaseUrl();
  if (!connectionString) {
    const err = new Error("database_unconfigured");
    err.code = "database_unconfigured";
    throw err;
  }
  if (!pool) {
    pool = new Pool({ ...poolConfig(connectionString), max: 5 });
  }
  return pool;
}

export async function closePool() {
  if (!pool) return;
  const current = pool;
  pool = undefined;
  await current.end();
}

export async function ensureSchema(db = getPool()) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS sessions (
      id UUID PRIMARY KEY,
      user_sub TEXT NOT NULL,
      stage TEXT NOT NULL CHECK (stage IN ('production', 'preview')),
      performed_on DATE NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);
  await db.query(`
    CREATE TABLE IF NOT EXISTS sets (
      id UUID PRIMARY KEY,
      session_id UUID NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      user_sub TEXT NOT NULL,
      stage TEXT NOT NULL CHECK (stage IN ('production', 'preview')),
      reps INTEGER NOT NULL CHECK (reps BETWEEN 1 AND 300),
      position SMALLINT NOT NULL CHECK (position BETWEEN 0 AND 19),
      UNIQUE (session_id, position)
    )
  `);
  await db.query(`
    CREATE INDEX IF NOT EXISTS sessions_owner_day
      ON sessions (user_sub, stage, performed_on DESC)
  `);
  await db.query(`
    CREATE TABLE IF NOT EXISTS notices (
      user_sub TEXT NOT NULL,
      stage TEXT NOT NULL CHECK (stage IN ('production', 'preview')),
      notice TEXT NOT NULL,
      seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      PRIMARY KEY (user_sub, stage, notice)
    )
  `);
}

function assertOwner(userSub, stage) {
  if (typeof userSub !== "string" || userSub === "" || userSub.length > 200) {
    const err = new Error("bad_owner");
    err.code = "bad_owner";
    throw err;
  }
  if (stage !== "production" && stage !== "preview") {
    const err = new Error("bad_stage");
    err.code = "bad_stage";
    throw err;
  }
}

export async function createSession(db, { userSub, stage, performedOn, sets }) {
  assertOwner(userSub, stage);
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const id = crypto.randomUUID();
    await client.query(
      `INSERT INTO sessions (id, user_sub, stage, performed_on)
       VALUES ($1, $2, $3, $4)`,
      [id, userSub, stage, performedOn],
    );
    for (let i = 0; i < sets.length; i++) {
      await client.query(
        `INSERT INTO sets (id, session_id, user_sub, stage, reps, position)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [crypto.randomUUID(), id, userSub, stage, sets[i], i],
      );
    }
    await client.query("COMMIT");
    const total = sets.reduce((sum, n) => sum + n, 0);
    return { id, performedOn, sets: [...sets], total };
  } catch (err) {
    try { await client.query("ROLLBACK"); } catch { /* already closed */ }
    throw err;
  } finally {
    client.release();
  }
}

export async function deleteSession(db, { userSub, stage, id }) {
  assertOwner(userSub, stage);
  const result = await db.query(
    `DELETE FROM sessions WHERE id = $1 AND user_sub = $2 AND stage = $3`,
    [id, userSub, stage],
  );
  return result.rowCount > 0;
}

function mapSession(row) {
  const parsed = typeof row.sets === "string" ? JSON.parse(row.sets) : row.sets;
  const sets = Array.isArray(parsed) ? parsed.map(Number) : [];
  return {
    id: row.id,
    performedOn: row.performed_on,
    createdAt: new Date(row.created_at).toISOString(),
    sets,
    total: Number(row.total),
  };
}

export async function progression(db, { userSub, stage, today }) {
  assertOwner(userSub, stage);
  const from = lastDays(today, 14)[0];
  const [sessionsResult, daysResult, datesResult, countResult, noticeResult] = await Promise.all([
    db.query(
      `SELECT s.id,
              s.performed_on::text AS performed_on,
              s.created_at,
              COALESCE(SUM(st.reps), 0)::int AS total,
              COALESCE(
                json_agg(st.reps ORDER BY st.position) FILTER (WHERE st.id IS NOT NULL),
                '[]'::json
              ) AS sets
         FROM sessions s
         LEFT JOIN sets st
           ON st.session_id = s.id
          AND st.user_sub = s.user_sub
          AND st.stage = s.stage
        WHERE s.user_sub = $1 AND s.stage = $2
        GROUP BY s.id
        ORDER BY s.performed_on DESC, s.created_at DESC
        LIMIT 80`,
      [userSub, stage],
    ),
    db.query(
      `SELECT s.performed_on::text AS performed_on,
              COALESCE(SUM(st.reps), 0)::int AS total
         FROM sessions s
         JOIN sets st
           ON st.session_id = s.id
          AND st.user_sub = s.user_sub
          AND st.stage = s.stage
        WHERE s.user_sub = $1 AND s.stage = $2
          AND s.performed_on BETWEEN $3::date AND $4::date
        GROUP BY s.performed_on`,
      [userSub, stage, from, today],
    ),
    db.query(
      `SELECT DISTINCT performed_on::text AS performed_on
         FROM sessions
        WHERE user_sub = $1 AND stage = $2 AND performed_on <= $3::date`,
      [userSub, stage, today],
    ),
    db.query(
      `SELECT COUNT(*)::int AS n FROM sessions WHERE user_sub = $1 AND stage = $2`,
      [userSub, stage],
    ),
    db.query(
      `SELECT 1 FROM notices
        WHERE user_sub = $1 AND stage = $2 AND notice = 'backup'`,
      [userSub, stage],
    ),
  ]);

  const byDay = new Map(daysResult.rows.map((row) => [row.performed_on, Number(row.total)]));
  const days = lastDays(today, 14).map((date) => ({ date, total: byDay.get(date) || 0 }));
  const sessions = sessionsResult.rows.map(mapSession);
  const todayTotal = days.length ? days[days.length - 1].total : 0;
  return {
    today,
    todayTotal,
    streak: streakEnding(datesResult.rows.map((row) => row.performed_on), today),
    sessionCount: countResult.rows[0].n,
    sessions,
    days,
    showBackupWarning: noticeResult.rowCount === 0,
  };
}

const SESSION_SQL = `
  SELECT s.id,
         s.performed_on::text AS performed_on,
         s.created_at,
         COALESCE(SUM(st.reps), 0)::int AS total,
         COALESCE(
           json_agg(st.reps ORDER BY st.position) FILTER (WHERE st.id IS NOT NULL),
           '[]'::json
         ) AS sets
    FROM sessions s
    LEFT JOIN sets st
      ON st.session_id = s.id
     AND st.user_sub = s.user_sub
     AND st.stage = s.stage
   WHERE s.user_sub = $1 AND s.stage = $2
   GROUP BY s.id
   ORDER BY s.performed_on ASC, s.created_at ASC`;

/** Every session for this viewer and stage. No other person's rows. */
export async function exportSessions(db, { userSub, stage }) {
  assertOwner(userSub, stage);
  const result = await db.query(SESSION_SQL, [userSub, stage]);
  return result.rows.map(mapSession);
}

export async function markBackupWarning(db, { userSub, stage }) {
  assertOwner(userSub, stage);
  await db.query(
    `INSERT INTO notices (user_sub, stage, notice)
     VALUES ($1, $2, 'backup')
     ON CONFLICT (user_sub, stage, notice) DO NOTHING`,
    [userSub, stage],
  );
}

export async function deleteOwner(db, userSub) {
  await db.query(`DELETE FROM sessions WHERE user_sub = $1`, [userSub]);
  await db.query(`DELETE FROM notices WHERE user_sub = $1`, [userSub]);
}
