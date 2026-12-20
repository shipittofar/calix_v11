import "server-only";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { storeDir } from "@/lib/settings/store";

/**
 * The visit database: SQLite (Node's built-in `node:sqlite`) in SETTINGS_DIR/analytics/visits.db.
 * One process writes it (the site runs as a single process, runbook §2); WAL mode lets the admin
 * read while visits are being written.
 *
 * It lives in its own folder so the settings backup and restore leave it alone: copying a live
 * SQLite file can catch it half-written. Back it up with `sqlite3 visits.db ".backup copy.db"`
 * (docs/admin-panel-runbook.md, "Visit statistics").
 *
 * Without SETTINGS_DIR there is no database: visits are not recorded and the admin says so.
 */

const SCHEMA_VERSION = 1;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS visitors (
  id TEXT PRIMARY KEY,
  first_seen INTEGER NOT NULL,
  first_day TEXT NOT NULL,
  last_seen INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  visitor_id TEXT NOT NULL,
  started INTEGER NOT NULL,
  last INTEGER NOT NULL,
  day TEXT NOT NULL,
  ip TEXT NOT NULL,
  country TEXT NOT NULL DEFAULT '',
  ua TEXT NOT NULL DEFAULT '',
  browser TEXT NOT NULL DEFAULT '',
  browser_version TEXT NOT NULL DEFAULT '',
  os TEXT NOT NULL DEFAULT '',
  os_version TEXT NOT NULL DEFAULT '',
  device TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  screen TEXT NOT NULL DEFAULT '',
  viewport TEXT NOT NULL DEFAULT '',
  dpr REAL NOT NULL DEFAULT 1,
  touch INTEGER NOT NULL DEFAULT 0,
  lang TEXT NOT NULL DEFAULT '',
  tz TEXT NOT NULL DEFAULT '',
  referrer TEXT NOT NULL DEFAULT '',
  ref_host TEXT NOT NULL DEFAULT '',
  utm_source TEXT NOT NULL DEFAULT '',
  utm_medium TEXT NOT NULL DEFAULT '',
  utm_campaign TEXT NOT NULL DEFAULT '',
  utm_term TEXT NOT NULL DEFAULT '',
  utm_content TEXT NOT NULL DEFAULT '',
  entry_path TEXT NOT NULL DEFAULT '',
  exit_path TEXT NOT NULL DEFAULT '',
  pageviews INTEGER NOT NULL DEFAULT 0,
  engaged_ms INTEGER NOT NULL DEFAULT 0,
  bot INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS sessions_visitor ON sessions (visitor_id, last);
CREATE INDEX IF NOT EXISTS sessions_day ON sessions (day, bot);
CREATE INDEX IF NOT EXISTS sessions_ip ON sessions (ip);
CREATE TABLE IF NOT EXISTS pageviews (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  visitor_id TEXT NOT NULL,
  ts INTEGER NOT NULL,
  last INTEGER NOT NULL,
  day TEXT NOT NULL,
  hour INTEGER NOT NULL,
  weekday INTEGER NOT NULL,
  path TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  prev_path TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL,
  engaged_ms INTEGER NOT NULL DEFAULT 0,
  scroll INTEGER NOT NULL DEFAULT 0,
  bot INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS pageviews_day ON pageviews (day, bot);
CREATE INDEX IF NOT EXISTS pageviews_visitor ON pageviews (visitor_id, ts);
CREATE INDEX IF NOT EXISTS pageviews_session ON pageviews (session_id, ts);
CREATE INDEX IF NOT EXISTS pageviews_ip ON pageviews (ip, ts);
CREATE INDEX IF NOT EXISTS pageviews_path ON pageviews (path, day);
CREATE INDEX IF NOT EXISTS pageviews_last ON pageviews (last);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pageview_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  visitor_id TEXT NOT NULL,
  ts INTEGER NOT NULL,
  day TEXT NOT NULL,
  name TEXT NOT NULL,
  path TEXT NOT NULL DEFAULT '',
  props TEXT NOT NULL DEFAULT '{}',
  bot INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS events_day ON events (day, bot);
CREATE INDEX IF NOT EXISTS events_visitor ON events (visitor_id, ts);
`;

export type SqlValue = string | number | bigint | null | Uint8Array;
export type Row = Record<string, SqlValue>;
export interface StatementSync {
  run(...params: SqlValue[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  get(...params: SqlValue[]): Row | undefined;
  all(...params: SqlValue[]): Row[];
}
export interface DatabaseSyncType {
  exec(sql: string): void;
  prepare(sql: string): StatementSync;
  close(): void;
}

type Holder = { db: DatabaseSyncType | null; failed: string | null };
const g = globalThis as unknown as { __calixVisitsDb?: Holder };

export function visitsDir(): string | null {
  const dir = storeDir();
  return dir ? join(dir, "analytics") : null;
}

/** The open database, or null when it is not configured or could not be opened (logged once). */
export function visitsDb(): DatabaseSyncType | null {
  const h = (g.__calixVisitsDb ??= { db: null, failed: null });
  if (h.db) return h.db;
  if (h.failed) return null;
  const dir = visitsDir();
  if (!dir) return null;
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    // Loaded on first use, so builds and pages that never record a visit don't touch SQLite.
    // getBuiltinModule keeps the bundler out of it; the types in this file are a minimal subset.
    const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as { DatabaseSync: new (path: string) => DatabaseSyncType };
    const db = new DatabaseSync(join(dir, "visits.db"));
    db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 3000; PRAGMA foreign_keys = OFF;");
    db.exec(SCHEMA);
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
    h.db = db;
    return db;
  } catch (error) {
    h.failed = error instanceof Error ? error.message : String(error);
    console.error(`[visits] the visit database could not be opened: ${h.failed}`);
    return null;
  }
}

export type VisitsStatus = { configured: boolean; ok: boolean; problem?: string };

export function visitsStatus(): VisitsStatus {
  if (!visitsDir()) return { configured: false, ok: false, problem: "SETTINGS_DIR is not set, so visits are not recorded." };
  const db = visitsDb();
  if (!db) return { configured: true, ok: false, problem: g.__calixVisitsDb?.failed ?? "The visit database could not be opened." };
  return { configured: true, ok: true };
}

/** Runs `fn` in one transaction (all or nothing). */
export function inTransaction<T>(db: DatabaseSyncType, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const out = fn();
    db.exec("COMMIT");
    return out;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/**
 * Removes sessions and visitors left without page views (after a deletion or the retention
 * clean-up) and recounts the sessions that lost some of theirs.
 */
export function tidy(db: DatabaseSyncType, touchedSessions: string[] = []) {
  db.exec("DELETE FROM sessions WHERE id NOT IN (SELECT session_id FROM pageviews)");
  db.exec("DELETE FROM visitors WHERE id NOT IN (SELECT visitor_id FROM pageviews)");
  db.exec("DELETE FROM events WHERE pageview_id NOT IN (SELECT id FROM pageviews)");
  const recount = db.prepare(
    `UPDATE sessions SET
       pageviews = (SELECT COUNT(*) FROM pageviews WHERE session_id = sessions.id),
       engaged_ms = (SELECT COALESCE(SUM(engaged_ms), 0) FROM pageviews WHERE session_id = sessions.id),
       entry_path = COALESCE((SELECT path FROM pageviews WHERE session_id = sessions.id ORDER BY ts ASC LIMIT 1), entry_path),
       exit_path = COALESCE((SELECT path FROM pageviews WHERE session_id = sessions.id ORDER BY ts DESC LIMIT 1), exit_path)
     WHERE id = ?`,
  );
  for (const id of touchedSessions) recount.run(id);
}
