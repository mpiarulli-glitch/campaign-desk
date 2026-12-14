// Duplicate Campaign Desk accounts.
//
// Two rev_clients rows with the same normalized name both show up in Forecast,
// and the picker used to append the raw id so they could be told apart. This
// module decides which row is the account that already holds the work, keeps
// that one in the picker, and merges the other only when an admin asks.
//
// Nothing here runs from startup or migrate(). mergeDuplicateGroup writes only
// when a caller passes confirm: "merge".

import type Database from "better-sqlite3";
import { normalizeClientMatchKey } from "./basecamp-client-match";
import { getDb, nowIso, type RevClient } from "./db";
import { listRevClients } from "./revenue";

export type DuplicateEvidence = {
  campaigns: number;
  snapshotRows: number;
  forecastTasks: number;
  forecastHours: number;
  sends: number;
  metrics: number;
  contacts: number;
  basecamp: number;
  integrations: number;
};

export type ScoredClient = {
  id: string;
  name: string;
  createdAt: string;
  active: boolean;
  archived: boolean;
  basecampProjectId: string;
  contactName: string;
  contactEmail: string;
  evidence: DuplicateEvidence;
  score: number;
};

export type DuplicateGroup = {
  key: string;
  survivorId: string;
  /** True when the kept row will be put back on active lists. */
  survivorWillBeActive: boolean;
  members: ScoredClient[];
};

const EMPTY_EVIDENCE: DuplicateEvidence = {
  campaigns: 0,
  snapshotRows: 0,
  forecastTasks: 0,
  forecastHours: 0,
  sends: 0,
  metrics: 0,
  contacts: 0,
  basecamp: 0,
  integrations: 0,
};

const SNAPSHOT_TABLES = [
  "snapshot_outreach",
  "snapshot_deliverables",
  "snapshot_entries",
  "snapshot_wins",
  "snapshot_metrics",
  "snapshot_leads",
  "snapshot_revenue_reports",
  "snapshot_department_notes",
  "snapshot_department_items",
  "snapshot_enrollments",
  "snapshot_department_pins",
];

const MEASURE_SKIP = new Set([
  "active",
  "completed",
  "resolved",
  "production_enrolled",
  "outreach_paused",
  "awaiting_reply",
  "all_day",
  "from_google",
  "google_managed",
  "sort_order",
]);

const TEXT_FILL = [
  "ghl_location_id",
  "klaviyo_account",
  "contact_name",
  "contact_email",
  "contact_phone",
  "poc",
  "account_manager",
  "tier",
  "website",
  "logo_path",
  "sentiment_override",
  "status_override",
  "videographer_id",
  "lifecycle_email_platform",
  "color_week",
  "production_cadence",
  "snapshot_token",
  "calendar_token",
  "schedule_token",
  "dashboard_token",
  "calendar_approved_by",
] as const;

const NULL_FILL = [
  "ltv",
  "snapshot_launch_date",
  "lifecycle_launch_date",
  "contract_start",
  "contract_end",
  "last_production_date",
  "calendar_approved_at",
] as const;

const ZERO_FILL = ["retainer", "monthly_cost", "monthly_email_quota"] as const;

function ident(name: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
    throw new Error(`Unexpected SQL name: ${name}`);
  }
  return `"${name}"`;
}

function tableNames(db: Database.Database): string[] {
  const rows = db
    .prepare(
      `SELECT name FROM sqlite_master
       WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`
    )
    .all() as Array<{ name: string }>;
  return rows.map((row) => row.name).filter((name) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name));
}

function columnInfo(db: Database.Database, table: string): Array<{ name: string; type: string }> {
  return db.prepare(`PRAGMA table_info(${ident(table)})`).all() as Array<{
    name: string;
    type: string;
  }>;
}

function hasColumn(db: Database.Database, table: string, column: string): boolean {
  return columnInfo(db, table).some((col) => col.name === column);
}

function countByClient(db: Database.Database, table: string): Map<string, number> {
  const map = new Map<string, number>();
  if (!tableNames(db).includes(table) || !hasColumn(db, table, "client_id")) return map;
  const rows = db
    .prepare(
      `SELECT client_id AS id, COUNT(*) AS n FROM ${ident(table)}
       WHERE TRIM(IFNULL(client_id, '')) != ''
       GROUP BY client_id`
    )
    .all() as Array<{ id: string; n: number }>;
  for (const row of rows) map.set(row.id, row.n);
  return map;
}

function addCounts(into: Map<string, number>, extra: Map<string, number>) {
  for (const [id, n] of extra) into.set(id, (into.get(id) || 0) + n);
}

/** How much of the real account lives on this row. Higher is the one to keep. */
export function scoreDuplicateEvidence(evidence: DuplicateEvidence): number {
  return (
    evidence.basecamp * 1000 +
    evidence.contacts * 800 +
    evidence.campaigns * 100 +
    evidence.snapshotRows * 50 +
    evidence.forecastTasks * 40 +
    Math.round(evidence.forecastHours * 10) +
    evidence.sends * 20 +
    evidence.metrics * 10 +
    evidence.integrations * 30
  );
}

function contactScore(client: RevClient): number {
  const fields = [client.contact_name, client.contact_email, client.contact_phone, client.poc];
  return fields.some((value) => (value || "").trim()) ? 1 : 0;
}

function forecastByProject(db: Database.Database): Map<string, { tasks: number; hours: number }> {
  const map = new Map<string, { tasks: number; hours: number }>();
  if (!tableNames(db).includes("forecast_tasks")) return map;
  const rows = db
    .prepare(
      `SELECT basecamp_project_id AS project,
              COUNT(*) AS tasks,
              COALESCE(SUM(hours), 0) + COALESCE(SUM(actual_hours), 0) AS hours
       FROM forecast_tasks
       WHERE TRIM(IFNULL(basecamp_project_id, '')) != ''
       GROUP BY basecamp_project_id`
    )
    .all() as Array<{ project: string; tasks: number; hours: number }>;
  for (const row of rows) {
    map.set(row.project, { tasks: row.tasks, hours: row.hours });
  }
  if (!tableNames(db).includes("forecast_time_logs")) return map;
  const logs = db
    .prepare(
      `SELECT t.basecamp_project_id AS project, COALESCE(SUM(l.hours), 0) AS hours
       FROM forecast_time_logs l
       JOIN forecast_tasks t ON t.id = l.task_id
       WHERE TRIM(IFNULL(t.basecamp_project_id, '')) != ''
       GROUP BY t.basecamp_project_id`
    )
    .all() as Array<{ project: string; hours: number }>;
  for (const row of logs) {
    const prev = map.get(row.project) || { tasks: 0, hours: 0 };
    prev.hours += row.hours;
    map.set(row.project, prev);
  }
  return map;
}

export function scoreClientRecord(client: RevClient, evidence: DuplicateEvidence): ScoredClient {
  return {
    id: client.id,
    name: client.name,
    createdAt: client.created_at || "",
    active: client.active === 1,
    archived: Boolean(client.archived_at),
    basecampProjectId: (client.basecamp_project_id || "").trim(),
    contactName: client.contact_name || "",
    contactEmail: client.contact_email || "",
    evidence,
    score: scoreDuplicateEvidence(evidence),
  };
}

function compareScored(a: ScoredClient, b: ScoredClient): number {
  if (a.score !== b.score) return b.score - a.score;
  const aTime = a.createdAt || "9999";
  const bTime = b.createdAt || "9999";
  if (aTime !== bTime) return aTime < bTime ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function chooseSurvivor(members: readonly ScoredClient[]): ScoredClient {
  if (!members.length) throw new Error("A duplicate group needs at least one account.");
  return [...members].sort(compareScored)[0];
}

function evidenceFor(db: Database.Database, clients: RevClient[]): Map<string, DuplicateEvidence> {
  const campaigns = countByClient(db, "campaigns");
  const sends = countByClient(db, "scheduled_sends");
  const metrics = countByClient(db, "rev_metrics");
  const integrations = countByClient(db, "client_integrations");
  const snapshots = new Map<string, number>();
  for (const table of SNAPSHOT_TABLES) addCounts(snapshots, countByClient(db, table));
  const forecast = forecastByProject(db);

  const out = new Map<string, DuplicateEvidence>();
  for (const client of clients) {
    const project = (client.basecamp_project_id || "").trim();
    const forecastRow = project ? forecast.get(project) : undefined;
    // Hours logged against a project count once. When two rows were given the
    // same project id, that shared work does not pick a winner by itself.
    const sharedProject =
      project &&
      clients.filter((row) => (row.basecamp_project_id || "").trim() === project).length > 1;
    out.set(client.id, {
      campaigns: campaigns.get(client.id) || 0,
      snapshotRows: snapshots.get(client.id) || 0,
      forecastTasks: sharedProject ? 0 : forecastRow?.tasks || 0,
      forecastHours: sharedProject ? 0 : forecastRow?.hours || 0,
      sends: sends.get(client.id) || 0,
      metrics: metrics.get(client.id) || 0,
      contacts: contactScore(client),
      basecamp: project ? 1 : 0,
      integrations: integrations.get(client.id) || 0,
    });
  }
  return out;
}

function scoredFrom(clients: RevClient[], evidence: Map<string, DuplicateEvidence>): ScoredClient[] {
  return clients.map((client) => scoreClientRecord(client, evidence.get(client.id) || EMPTY_EVIDENCE));
}

/** Every normalized name that belongs to more than one account. */
export function listDuplicateGroups(clients?: RevClient[]): DuplicateGroup[] {
  const rows = clients ?? listRevClients(true, { includeArchived: true });
  const evidence = evidenceFor(getDb(), rows);
  const scored = scoredFrom(rows, evidence);
  const groups = new Map<string, ScoredClient[]>();
  for (const member of scored) {
    const key = normalizeClientMatchKey(member.name);
    if (!key) continue;
    const group = groups.get(key);
    if (group) group.push(member);
    else groups.set(key, [member]);
  }
  const out: DuplicateGroup[] = [];
  for (const [key, members] of groups) {
    if (members.length < 2) continue;
    members.sort(compareScored);
    const survivor = members[0];
    const anyLive = members.some((member) => member.active && !member.archived);
    out.push({
      key,
      survivorId: survivor.id,
      survivorWillBeActive: anyLive,
      members,
    });
  }
  out.sort((a, b) => a.members[0].name.localeCompare(b.members[0].name, undefined, { sensitivity: "base" }));
  return out;
}

/** Groups that still have two live rows. An archived copy is already off the picker. */
export function listOpenDuplicateGroups(): DuplicateGroup[] {
  return listDuplicateGroups().filter(
    (group) => group.members.filter((member) => !member.archived).length >= 2
  );
}

/**
 * One picker row per account name.
 *
 * `clients` is the active list the picker was about to show. A name that
 * already has a stronger row drops the empty copy, so the label stays the
 * account name.
 */
export function clientsForForecastPicker<T extends { id: string; name: string }>(
  clients: readonly T[],
  scored: readonly ScoredClient[]
): T[] {
  const meta = new Map(scored.map((row) => [row.id, row]));
  const groups = new Map<string, T[]>();
  const kept: T[] = [];
  for (const client of clients) {
    const key = normalizeClientMatchKey(client.name);
    if (!key) {
      kept.push(client);
      continue;
    }
    const group = groups.get(key);
    if (group) group.push(client);
    else groups.set(key, [client]);
  }
  for (const group of groups.values()) {
    if (group.length === 1) {
      kept.push(group[0]);
      continue;
    }
    const winner = [...group].sort((a, b) => {
      const left = meta.get(a.id);
      const right = meta.get(b.id);
      if (left && right) return compareScored(left, right);
      if (left) return -1;
      if (right) return 1;
      return a.id < b.id ? -1 : 1;
    })[0];
    kept.push(winner);
  }
  return kept;
}

export function activeClientsForForecastPicker<T extends { id: string; name: string }>(
  clients: readonly T[]
): T[] {
  const scored = listDuplicateGroups().flatMap((group) => group.members);
  const known = new Set(scored.map((row) => row.id));
  const extras = clients
    .filter((client) => !known.has(client.id))
    .map((client) => ({
      id: client.id,
      name: client.name,
      createdAt: "",
      active: true,
      archived: false,
      basecampProjectId: "",
      contactName: "",
      contactEmail: "",
      evidence: EMPTY_EVIDENCE,
      score: 0,
    }));
  return clientsForForecastPicker(clients, [...scored, ...extras]);
}

export type ClientCreateDecision =
  | { action: "create" }
  | { action: "reuse"; client: RevClient }
  | { action: "archived"; client: RevClient };

/** What "add client" should do when this name is already on file. */
export function clientCreateDecision(name: string): ClientCreateDecision {
  const key = normalizeClientMatchKey(name);
  if (!key) return { action: "create" };
  const matches = listRevClients(true, { includeArchived: true }).filter(
    (client) => normalizeClientMatchKey(client.name) === key
  );
  if (!matches.length) return { action: "create" };
  const evidence = evidenceFor(getDb(), matches);
  const live = matches.filter((client) => !client.archived_at);
  const pool = live.length ? live : matches;
  const survivor = chooseSurvivor(scoredFrom(pool, evidence));
  const client = pool.find((row) => row.id === survivor.id) || pool[0];
  if (!live.length) return { action: "archived", client };
  return { action: "reuse", client };
}

/** True when a row with this normalized name already exists, archived or not. */
export function clientNameIsTaken(name: string): boolean {
  const key = normalizeClientMatchKey(name);
  if (!key) return false;
  const db = getDb();
  const rows = db.prepare(`SELECT name FROM rev_clients`).all() as Array<{ name: string }>;
  return rows.some((row) => normalizeClientMatchKey(row.name) === key);
}

type SqlRow = Record<string, unknown> & { rowid: number };

function uniqueClientKeys(db: Database.Database, table: string): string[][] {
  const indexes = db.prepare(`PRAGMA index_list(${ident(table)})`).all() as Array<{
    name: string;
    unique: number;
  }>;
  const sets: string[][] = [];
  for (const index of indexes) {
    if (!index.unique) continue;
    const cols = db.prepare(`PRAGMA index_info(${ident(index.name)})`).all() as Array<{
      name: string;
    }>;
    const names = cols.map((col) => col.name).filter((name) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(name));
    if (names.includes("client_id")) sets.push(names);
  }
  return sets;
}

function isMeasure(col: { name: string; type: string }): boolean {
  if (MEASURE_SKIP.has(col.name)) return false;
  if (col.name === "id" || col.name === "client_id" || col.name.endsWith("_id")) return false;
  if (col.name.endsWith("_at")) return false;
  const type = (col.type || "").toUpperCase();
  return type.includes("INT") || type.includes("REAL") || type.includes("NUM") || type === "";
}

function foldConflict(
  db: Database.Database,
  table: string,
  cols: Array<{ name: string; type: string }>,
  survivor: SqlRow,
  loser: SqlRow
) {
  const sets: string[] = [];
  const values: unknown[] = [];
  for (const col of cols) {
    if (col.name === "client_id" || col.name === "id") continue;
    const next = survivor[col.name];
    const from = loser[col.name];
    if (MEASURE_SKIP.has(col.name)) {
      const maxed = Math.max(Number(next || 0), Number(from || 0));
      if (maxed !== Number(next || 0)) {
        sets.push(`${ident(col.name)} = ?`);
        values.push(maxed);
      }
      continue;
    }
    if (isMeasure(col)) {
      const summed = Number(next || 0) + Number(from || 0);
      if (summed !== Number(next || 0)) {
        sets.push(`${ident(col.name)} = ?`);
        values.push(summed);
      }
      continue;
    }
    if (typeof from === "string" && from.trim()) {
      const current = typeof next === "string" ? next.trim() : "";
      if (!current) {
        sets.push(`${ident(col.name)} = ?`);
        values.push(from);
      } else if (
        current !== from.trim() &&
        (col.name === "note" || col.name === "notes" || col.name === "body" || col.name === "detail")
      ) {
        sets.push(`${ident(col.name)} = ?`);
        values.push(`${current}\n${from.trim()}`);
      }
    }
  }
  if (sets.length) {
    db.prepare(`UPDATE ${ident(table)} SET ${sets.join(", ")} WHERE rowid = ?`).run(
      ...values,
      survivor.rowid
    );
  }
  db.prepare(`DELETE FROM ${ident(table)} WHERE rowid = ?`).run(loser.rowid);
}

function moveClientIds(db: Database.Database, fromId: string, toId: string): Record<string, number> {
  const moved: Record<string, number> = {};
  for (const table of tableNames(db)) {
    if (table === "rev_clients") continue;
    const cols = columnInfo(db, table);
    if (!cols.some((col) => col.name === "client_id")) continue;
    const rows = db
      .prepare(`SELECT rowid AS rowid, * FROM ${ident(table)} WHERE client_id = ?`)
      .all(fromId) as SqlRow[];
    if (!rows.length) continue;
    const keys = uniqueClientKeys(db, table);
    let count = 0;
    for (const row of rows) {
      let conflict: SqlRow | undefined;
      for (const key of keys) {
        const where = key.map((col) => `${ident(col)} IS ?`).join(" AND ");
        const params = key.map((col) => (col === "client_id" ? toId : row[col]));
        const hit = db
          .prepare(`SELECT rowid AS rowid, * FROM ${ident(table)} WHERE ${where}`)
          .get(...params) as SqlRow | undefined;
        if (hit && hit.rowid !== row.rowid) {
          conflict = hit;
          break;
        }
      }
      if (conflict) {
        foldConflict(db, table, cols, conflict, row);
      } else {
        db.prepare(`UPDATE ${ident(table)} SET client_id = ? WHERE rowid = ?`).run(toId, row.rowid);
      }
      count += 1;
    }
    moved[table] = count;
  }
  return moved;
}

function retargetNames(db: Database.Database, fromName: string, toName: string): Record<string, number> {
  const moved: Record<string, number> = {};
  if (!fromName || fromName === toName) return moved;
  for (const table of tableNames(db)) {
    const cols = columnInfo(db, table);
    for (const col of cols) {
      const named =
        col.name === "client_name" || (table === "forecast_tasks" && col.name === "client");
      if (!named) continue;
      const result = db
        .prepare(`UPDATE ${ident(table)} SET ${ident(col.name)} = ? WHERE ${ident(col.name)} = ?`)
        .run(toName, fromName);
      if (result.changes) moved[`${table}.${col.name}`] = result.changes;
    }
  }
  return moved;
}

function blank(value: unknown): boolean {
  if (value == null) return true;
  if (typeof value === "string") return value.trim() === "";
  if (typeof value === "number") return value === 0;
  return false;
}

function fillSurvivor(db: Database.Database, survivor: RevClient, loser: RevClient): string[] {
  const filled: string[] = [];
  const sets: string[] = [];
  const values: unknown[] = [];
  const put = (column: string, value: unknown) => {
    sets.push(`${ident(column)} = ?`);
    values.push(value);
    filled.push(column);
  };
  const survivorRow = survivor as unknown as Record<string, unknown>;
  const loserRow = loser as unknown as Record<string, unknown>;
  for (const column of TEXT_FILL) {
    if (!(column in survivorRow)) continue;
    if (!blank(survivorRow[column]) || blank(loserRow[column])) continue;
    // Clear the loser first so a unique token can move.
    db.prepare(`UPDATE rev_clients SET ${ident(column)} = '' WHERE id = ?`).run(loser.id);
    put(column, loserRow[column]);
  }
  const survivorProject = (survivor.basecamp_project_id || "").trim();
  const loserProject = (loser.basecamp_project_id || "").trim();
  if (!survivorProject && loserProject) put("basecamp_project_id", loserProject);
  if (!survivor.basecamp_contact_id && loser.basecamp_contact_id) {
    put("basecamp_contact_id", loser.basecamp_contact_id);
  }
  for (const column of NULL_FILL) {
    if (!(column in survivorRow)) continue;
    if (survivorRow[column] != null && survivorRow[column] !== "") continue;
    if (loserRow[column] == null || loserRow[column] === "") continue;
    put(column, loserRow[column]);
  }
  for (const column of ZERO_FILL) {
    if (!(column in survivorRow)) continue;
    if (!blank(survivorRow[column]) || blank(loserRow[column])) continue;
    put(column, loserRow[column]);
  }
  if (sets.length) {
    sets.push(`${ident("updated_at")} = ?`);
    values.push(nowIso());
    db.prepare(`UPDATE rev_clients SET ${sets.join(", ")} WHERE id = ?`).run(...values, survivor.id);
  }
  return filled;
}

export type MergeResult = {
  ok: true;
  alreadyMerged: boolean;
  survivorId: string;
  loserIds: string[];
  moved: Record<string, number>;
  names: Record<string, number>;
  filled: string[];
  basecampLeftBehind: string[];
};

function leftoverClientIds(db: Database.Database, clientId: string): number {
  let n = 0;
  for (const table of tableNames(db)) {
    if (table === "rev_clients") continue;
    if (!hasColumn(db, table, "client_id")) continue;
    const row = db
      .prepare(`SELECT COUNT(*) AS n FROM ${ident(table)} WHERE client_id = ?`)
      .get(clientId) as { n: number };
    n += row.n;
  }
  return n;
}

/**
 * Move every reference from the other rows in a duplicate group onto the
 * survivor, then archive those rows.
 *
 * Safe to run again: a second pass finds nothing left to move.
 * Refuses unless confirm is the literal "merge".
 */
export function mergeDuplicateGroup(input: {
  survivorId: string;
  confirm: string;
  archivedBy?: string;
}): MergeResult {
  if (input.confirm !== "merge") {
    throw new Error("Confirm the merge before any account is changed.");
  }
  const groups = listDuplicateGroups();
  const group = groups.find((row) => row.survivorId === input.survivorId);
  if (!group) throw new Error("That account is not the one to keep for a duplicate name.");
  const losers = group.members.filter((member) => member.id !== group.survivorId);
  if (!losers.length) throw new Error("Nothing to merge.");

  const db = getDb();
  return db.transaction(() => {
    let survivor = db.prepare(`SELECT * FROM rev_clients WHERE id = ?`).get(group.survivorId) as
      | RevClient
      | undefined;
    if (!survivor) throw new Error("The account to keep is gone.");
    const moved: Record<string, number> = {};
    const names: Record<string, number> = {};
    const filled: string[] = [];
    const basecampLeftBehind: string[] = [];
    const loserIds: string[] = [];
    let already = true;

    for (const loserScore of losers) {
      survivor = db.prepare(`SELECT * FROM rev_clients WHERE id = ?`).get(group.survivorId) as RevClient;
      const loser = db.prepare(`SELECT * FROM rev_clients WHERE id = ?`).get(loserScore.id) as
        | RevClient
        | undefined;
      if (!loser || !survivor) continue;
      if (normalizeClientMatchKey(loser.name) !== normalizeClientMatchKey(survivor.name)) {
        throw new Error("Those accounts no longer share a name.");
      }
      loserIds.push(loser.id);
      const loserProject = (loser.basecamp_project_id || "").trim();
      const survivorProject = (survivor.basecamp_project_id || "").trim();
      if (loserProject && survivorProject && loserProject !== survivorProject) {
        basecampLeftBehind.push(loserProject);
      }
      const filledNow = fillSurvivor(db, survivor, loser);
      if (filledNow.length) already = false;
      for (const column of filledNow) {
        if (!filled.includes(column)) filled.push(column);
      }
      const movedIds = moveClientIds(db, loser.id, survivor.id);
      const movedNames = retargetNames(db, loser.name, survivor.name);
      if (Object.keys(movedIds).length || Object.keys(movedNames).length || !loser.archived_at) {
        already = false;
      }
      for (const [table, count] of Object.entries(movedIds)) {
        moved[table] = (moved[table] || 0) + count;
      }
      for (const [column, count] of Object.entries(movedNames)) {
        names[column] = (names[column] || 0) + count;
      }
      if (leftoverClientIds(db, loser.id) > 0) {
        throw new Error(`Some records still point at ${loser.name}. Nothing was saved.`);
      }
      const ts = nowIso();
      db.prepare(
        `UPDATE rev_clients
            SET archived_at = COALESCE(archived_at, ?),
                archived_by = CASE WHEN TRIM(IFNULL(archived_by, '')) = '' THEN ? ELSE archived_by END,
                active = 0,
                updated_at = ?
          WHERE id = ?`
      ).run(ts, (input.archivedBy || "merge").trim() || "merge", ts, loser.id);
    }

    if (!survivor) throw new Error("The account to keep is gone.");
    if (group.survivorWillBeActive && (survivor.archived_at || !survivor.active)) {
      already = false;
      const ts = nowIso();
      db.prepare(
        `UPDATE rev_clients
            SET archived_at = NULL, archived_by = '', active = 1, updated_at = ?
          WHERE id = ?`
      ).run(ts, survivor.id);
    }

    return {
      ok: true as const,
      alreadyMerged: already && loserIds.length > 0 && Object.keys(moved).length === 0,
      survivorId: survivor.id,
      loserIds,
      moved,
      names,
      filled,
      basecampLeftBehind,
    };
  })();
}
