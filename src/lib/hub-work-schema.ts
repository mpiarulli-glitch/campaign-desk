// Home command center tables.
//
// Cached Basecamp to-dos (same idea as basecamp_events) and the queue of
// actions Campaign Desk Manager proposes for a lead to approve.
//
// CREATE TABLE IF NOT EXISTS does nothing once a table exists, so a database
// from an earlier boot will not grow new columns on its own. Columns are
// added with ALTER TABLE first. Indexes are created only after that, because
// an index on a column that is not there yet aborts schema setup.

import type Database from "better-sqlite3";

type ColumnSpec = {
  name: string;
  ddl: string;
};

const TODO_COLUMNS: ColumnSpec[] = [
  { name: "project_id", ddl: "TEXT NOT NULL DEFAULT ''" },
  { name: "client_id", ddl: "TEXT" },
  { name: "client_name", ddl: "TEXT NOT NULL DEFAULT ''" },
  { name: "project_name", ddl: "TEXT NOT NULL DEFAULT ''" },
  { name: "title", ddl: "TEXT NOT NULL DEFAULT ''" },
  { name: "list_name", ddl: "TEXT NOT NULL DEFAULT ''" },
  { name: "app_url", ddl: "TEXT NOT NULL DEFAULT ''" },
  { name: "due_on", ddl: "TEXT" },
  { name: "starts_on", ddl: "TEXT" },
  { name: "completed", ddl: "INTEGER NOT NULL DEFAULT 0" },
  { name: "completed_at", ddl: "TEXT NOT NULL DEFAULT ''" },
  { name: "assignee_ids", ddl: "TEXT NOT NULL DEFAULT ''" },
  { name: "assignee_slugs", ddl: "TEXT NOT NULL DEFAULT ''" },
  { name: "kind", ddl: "TEXT NOT NULL DEFAULT 'todo'" },
  { name: "source", ddl: "TEXT NOT NULL DEFAULT 'project'" },
  { name: "synced_at", ddl: "TEXT NOT NULL DEFAULT ''" },
];

const ACTION_COLUMNS: ColumnSpec[] = [
  { name: "suggestion_id", ddl: "TEXT NOT NULL DEFAULT ''" },
  { name: "kind", ddl: "TEXT NOT NULL DEFAULT ''" },
  { name: "status", ddl: "TEXT NOT NULL DEFAULT 'queued'" },
  { name: "payload", ddl: "TEXT NOT NULL DEFAULT '{}'" },
  { name: "summary", ddl: "TEXT NOT NULL DEFAULT ''" },
  { name: "client_id", ddl: "TEXT" },
  { name: "todo_id", ddl: "TEXT" },
  { name: "created_by", ddl: "TEXT NOT NULL DEFAULT ''" },
  { name: "created_at", ddl: "TEXT NOT NULL DEFAULT ''" },
  { name: "updated_at", ddl: "TEXT NOT NULL DEFAULT ''" },
  { name: "resolved_at", ddl: "TEXT" },
];

function columnNames(database: Database.Database, table: string): string[] {
  const rows = database.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return rows.map((row) => row.name);
}

function ensureColumns(database: Database.Database, table: string, columns: ColumnSpec[]) {
  const have = new Set(columnNames(database, table));
  for (const column of columns) {
    if (have.has(column.name)) continue;
    database.exec(`ALTER TABLE ${table} ADD COLUMN ${column.name} ${column.ddl}`);
  }
}

export function ensureHubWorkSchema(database: Database.Database): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS basecamp_todos (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL DEFAULT '',
      client_id TEXT,
      client_name TEXT NOT NULL DEFAULT '',
      project_name TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL DEFAULT '',
      list_name TEXT NOT NULL DEFAULT '',
      app_url TEXT NOT NULL DEFAULT '',
      due_on TEXT,
      starts_on TEXT,
      completed INTEGER NOT NULL DEFAULT 0,
      completed_at TEXT NOT NULL DEFAULT '',
      assignee_ids TEXT NOT NULL DEFAULT '',
      assignee_slugs TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL DEFAULT 'todo',
      source TEXT NOT NULL DEFAULT 'project',
      synced_at TEXT NOT NULL DEFAULT ''
    );
  `);
  ensureColumns(database, "basecamp_todos", TODO_COLUMNS);
  database.exec(`
    CREATE INDEX IF NOT EXISTS idx_bctodos_due ON basecamp_todos(due_on);
    CREATE INDEX IF NOT EXISTS idx_bctodos_client ON basecamp_todos(client_id);
    CREATE INDEX IF NOT EXISTS idx_bctodos_completed ON basecamp_todos(completed, due_on);
    CREATE INDEX IF NOT EXISTS idx_bctodos_project ON basecamp_todos(project_id);
  `);

  database.exec(`
    CREATE TABLE IF NOT EXISTS hub_command_actions (
      id TEXT PRIMARY KEY,
      suggestion_id TEXT NOT NULL DEFAULT '',
      kind TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'queued',
      payload TEXT NOT NULL DEFAULT '{}',
      summary TEXT NOT NULL DEFAULT '',
      client_id TEXT,
      todo_id TEXT,
      created_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT '',
      resolved_at TEXT
    );
  `);
  ensureColumns(database, "hub_command_actions", ACTION_COLUMNS);
  database.exec(`
    CREATE INDEX IF NOT EXISTS idx_hub_cmd_status ON hub_command_actions(status, updated_at);
    CREATE INDEX IF NOT EXISTS idx_hub_cmd_suggestion ON hub_command_actions(suggestion_id);
  `);
}
