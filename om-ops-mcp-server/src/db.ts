/**
 * SQLite persistence layer for the OM Ops MCP server.
 *
 * Uses the built-in `node:sqlite` module (Node >= 22.5), so the server has
 * zero native dependencies. The database file location can be overridden
 * with the OM_OPS_DB_PATH environment variable; by default it lives in
 * ~/.om-ops/om-ops.db so it survives across working directories.
 */
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { homedir } from "node:os";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS clients (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  contact_name  TEXT,
  contact_email TEXT,
  industry      TEXT,
  status        TEXT NOT NULL DEFAULT 'active',
  monthly_fee   REAL,
  currency      TEXT NOT NULL DEFAULT 'CLP',
  notes         TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS projects (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id    INTEGER NOT NULL REFERENCES clients(id),
  name         TEXT NOT NULL,
  service_type TEXT NOT NULL DEFAULT 'other',
  status       TEXT NOT NULL DEFAULT 'planning',
  start_date   TEXT,
  end_date     TEXT,
  notes        TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS tasks (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id    INTEGER REFERENCES clients(id),
  project_id   INTEGER REFERENCES projects(id),
  title        TEXT NOT NULL,
  description  TEXT,
  assignee     TEXT,
  status       TEXT NOT NULL DEFAULT 'todo',
  priority     TEXT NOT NULL DEFAULT 'medium',
  due_date     TEXT,
  completed_at TEXT,
  created_at   TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at   TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS campaigns (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id      INTEGER NOT NULL REFERENCES clients(id),
  project_id     INTEGER REFERENCES projects(id),
  name           TEXT NOT NULL,
  platform       TEXT NOT NULL DEFAULT 'meta',
  objective      TEXT,
  budget_monthly REAL,
  currency       TEXT NOT NULL DEFAULT 'CLP',
  status         TEXT NOT NULL DEFAULT 'draft',
  start_date     TEXT,
  end_date       TEXT,
  notes          TEXT,
  created_at     TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS campaign_metrics (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id INTEGER NOT NULL REFERENCES campaigns(id),
  period      TEXT NOT NULL,
  spend       REAL NOT NULL DEFAULT 0,
  impressions INTEGER NOT NULL DEFAULT 0,
  clicks      INTEGER NOT NULL DEFAULT 0,
  leads       INTEGER NOT NULL DEFAULT 0,
  conversions INTEGER NOT NULL DEFAULT 0,
  notes       TEXT,
  updated_at  TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (campaign_id, period)
);

CREATE TABLE IF NOT EXISTS invoices (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id   INTEGER NOT NULL REFERENCES clients(id),
  number      TEXT,
  description TEXT,
  amount      REAL NOT NULL,
  currency    TEXT NOT NULL DEFAULT 'CLP',
  issue_date  TEXT,
  due_date    TEXT,
  paid_date   TEXT,
  status      TEXT NOT NULL DEFAULT 'draft',
  created_at  TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_projects_client ON projects(client_id);
CREATE INDEX IF NOT EXISTS idx_tasks_client ON tasks(client_id);
CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id);
CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
CREATE INDEX IF NOT EXISTS idx_campaigns_client ON campaigns(client_id);
CREATE INDEX IF NOT EXISTS idx_metrics_campaign ON campaign_metrics(campaign_id);
CREATE INDEX IF NOT EXISTS idx_invoices_client ON invoices(client_id);
CREATE INDEX IF NOT EXISTS idx_invoices_status ON invoices(status);
`;

export function defaultDbPath(): string {
  return process.env.OM_OPS_DB_PATH ?? join(homedir(), ".om-ops", "om-ops.db");
}

let db: DatabaseSync | null = null;

/** Open (and lazily initialize) the database. */
export function getDb(): DatabaseSync {
  if (db) return db;
  const path = defaultDbPath();
  if (path !== ":memory:") {
    mkdirSync(dirname(path), { recursive: true });
  }
  db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(SCHEMA);
  return db;
}

/** Close the database (used by tests/seed scripts). */
export function closeDb(): void {
  if (db) {
    db.close();
    db = null;
  }
}

export type Row = Record<string, string | number | null>;

/** Run a SELECT returning all rows. */
export function all(sql: string, params: (string | number)[] = []): Row[] {
  return getDb().prepare(sql).all(...params) as Row[];
}

/** Run a SELECT returning the first row or undefined. */
export function one(sql: string, params: (string | number)[] = []): Row | undefined {
  return getDb().prepare(sql).get(...params) as Row | undefined;
}

/** Run an INSERT/UPDATE/DELETE, returning lastInsertRowid/changes. */
export function run(
  sql: string,
  params: (string | number | null)[] = []
): { lastInsertRowid: number; changes: number } {
  const result = getDb().prepare(sql).run(...params);
  return {
    lastInsertRowid: Number(result.lastInsertRowid),
    changes: Number(result.changes),
  };
}

/** Fetch a row by id from a table, or undefined. */
export function findById(table: string, id: number): Row | undefined {
  return one(`SELECT * FROM ${table} WHERE id = ?`, [id]);
}

/**
 * Build and run a dynamic INSERT from a field map (only defined values are
 * inserted). Returns the newly created row.
 */
export function insertRow(table: string, fields: Record<string, string | number | null | undefined>): Row {
  const entries = Object.entries(fields).filter(([, v]) => v !== undefined);
  const cols = entries.map(([k]) => k);
  const placeholders = cols.map(() => "?").join(", ");
  const values = entries.map(([, v]) => v as string | number | null);
  const { lastInsertRowid } = run(
    `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${placeholders})`,
    values
  );
  return findById(table, lastInsertRowid) as Row;
}

/**
 * Build and run a dynamic UPDATE from a field map (only defined values are
 * updated) and bump updated_at. Returns the updated row, or undefined when
 * the id does not exist. Throws when no fields were provided.
 */
export function updateRow(
  table: string,
  id: number,
  fields: Record<string, string | number | null | undefined>
): Row | undefined {
  const entries = Object.entries(fields).filter(([, v]) => v !== undefined);
  if (entries.length === 0) {
    throw new Error("No fields to update: provide at least one field to change.");
  }
  if (!findById(table, id)) return undefined;
  const sets = entries.map(([k]) => `${k} = ?`).join(", ");
  const values = entries.map(([, v]) => v as string | number | null);
  run(`UPDATE ${table} SET ${sets}, updated_at = datetime('now') WHERE id = ?`, [...values, id]);
  return findById(table, id);
}

/**
 * Run a paginated SELECT with a shared WHERE clause, returning the page of
 * rows plus the total match count.
 */
export function pagedQuery(
  table: string,
  where: string[],
  params: (string | number)[],
  orderBy: string,
  limit: number,
  offset: number
): { total: number; rows: Row[] } {
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const totalRow = one(`SELECT COUNT(*) AS n FROM ${table} ${whereSql}`, params);
  const total = Number(totalRow?.n ?? 0);
  const rows = all(
    `SELECT * FROM ${table} ${whereSql} ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );
  return { total, rows };
}
