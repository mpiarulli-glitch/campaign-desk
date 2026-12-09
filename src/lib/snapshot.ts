import { nanoid } from "nanoid";
import { isTeam } from "./people";
import { businessModelLabel, resolveClientLogoUrl } from "./revenue";
import { deliverableVisibleTo, forcedDepartmentTeam, teamToStore } from "./snapshot-fill";
import { enrolledClientIds, isSnapshotEnrolled } from "./snapshot-enrollment";
import { migrateLegacyDepartmentNotes } from "./snapshot-departments";
import { inferDeliverableCadenceLabel, inferDeliverableKind } from "./snapshot-kind";
import { countsAsDeliverableMet } from "./deliverable-met";
import {
  normSnapshotStatus,
  SNAPSHOT_BEHIND_DONE_STATUSES,
  type SnapshotStatus,
} from "./snapshot-status";
import {
  getDb,
  nowIso,
  type CadenceUnit,
  type DeliverableKind,
  type LeadConverted,
  type LeadSource,
  type RevClient,
  type SnapshotDeliverable,
  type SnapshotLead,
  type SnapshotMetric,
  type SnapshotRevenueReport,
  type SnapshotWin,
} from "./db";
import { addWeeks, currentWeek, mondayOf } from "./week";
import { metricPeriodLabel, normalizeMetricPeriod } from "./metric-period";
import {
  backfillWeekRange,
  isPeriodAnchorWeek,
  resolveBackfillCell,
  type BackfillCell,
  type BackfillEntryMap,
  type BackfillRow,
} from "./snapshot-backfill";
import {
  periodEndExclusiveFor,
  periodStartFor,
  weekOfYmd,
} from "./snapshot-entry-date";
import { catchUpPeriods, resolveSnapshotLaunchDate, addCalendarMonths } from "./snapshot-catchup";

export {
  defaultLoggedForDate,
  entryWeekStartForDate,
  loggedForTargetsOtherPeriod,
  periodStartFor,
} from "./snapshot-entry-date";

export {
  BACKFILL_WEEK_COUNT,
  backfillColumns,
  backfillWeekRange,
  isPeriodAnchorWeek,
  resolveBackfillCell,
  type BackfillCell,
  type BackfillColumn,
  type BackfillRow,
} from "./snapshot-backfill";

export type {
  CadenceUnit,
  DeliverableKind,
  LeadConverted,
  LeadSource,
  SnapshotDeliverable,
  SnapshotLead,
  SnapshotRevenueReport,
  SnapshotStatus,
  SnapshotWin,
  SnapshotMetric,
};

// Re-exported so server code reaching for snapshot helpers finds these here too.
// They live in ./metric-period because they are pure, and a client component that
// needs to format a period must not pull better-sqlite3 in behind it.
export { metricPeriodLabel, normalizeMetricPeriod };

function normKind(v: unknown): DeliverableKind {
  return v === "one_time" ? "one_time" : "recurring";
}

const CADENCE_UNITS: CadenceUnit[] = ["weekly", "monthly", "quarterly"];
function normCadenceUnit(v: unknown): CadenceUnit {
  return CADENCE_UNITS.includes(v as CadenceUnit) ? (v as CadenceUnit) : "monthly";
}

export const CADENCE_UNIT_OPTIONS: { value: CadenceUnit; label: string }[] = [
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
  { value: "quarterly", label: "Quarterly" },
];

function todayYmd(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export {
  isSnapshotContractMet,
  SNAPSHOT_BEHIND_DONE_STATUSES,
  SNAPSHOT_MET_STATUSES,
  SNAPSHOT_STATUSES,
  SNAPSHOT_STATUS_SHORT,
  snapshotStatusLabel,
} from "./snapshot-status";

function normStatus(v: unknown): SnapshotStatus {
  return normSnapshotStatus(v);
}

/* ------------------------------------------------------------ accounts */

export interface SnapshotAccount extends RevClient {
  deliverable_count: number;
}

export function listAccounts(): SnapshotAccount[] {
  const rows = getDb()
    .prepare(
      `SELECT c.*,
        (SELECT COUNT(*) FROM snapshot_deliverables d
          WHERE d.client_id = c.id AND d.active = 1) AS deliverable_count
       FROM rev_clients c
       WHERE c.active = 1
         AND c.archived_at IS NULL
       ORDER BY c.name COLLATE NOCASE`
    )
    .all() as SnapshotAccount[];
  const enrolled = enrolledClientIds();
  return rows.filter((row) => enrolled.has(row.id));
}

/** Card data for the weekly snapshot client picker grid. */
export interface SnapshotAccountPickerCard {
  id: string;
  name: string;
  /** Department lines added on the current snapshot week. */
  tasks_started: number;
  /** Wins logged on the current snapshot week. */
  wins: number;
  logo_url: string | null;
  website: string;
  category: string;
}

const TIER_LABELS: Record<string, string> = {
  tier1: "Tier 1",
  tier2: "Tier 2",
  tier3: "Tier 3",
  standard: "Standard",
  premium: "Premium",
  vip: "VIP",
};

function pickerCategory(account: SnapshotAccount): string {
  const tier = (account.tier || "").trim();
  if (tier && TIER_LABELS[tier]) return TIER_LABELS[tier];
  if (tier) return tier.replace(/_/g, " ");
  return businessModelLabel(account.business_model);
}

/**
 * This week's snapshot activity for the client cards.
 *
 * Tasks are department lines added for the week (what the team logged). Wins
 * are the weekly wins filed on that same Monday. Other weeks, and the
 * deliverable roster, are not included.
 */
export function snapshotWeekActivity(
  weekStart: string
): Map<string, { tasks: number; wins: number }> {
  migrateLegacyDepartmentNotes();
  const db = getDb();
  const tasks = db
    .prepare(
      `SELECT client_id, COUNT(*) AS n
       FROM snapshot_department_items
       WHERE week_start = ? AND TRIM(body) != '' AND hidden = 0
       GROUP BY client_id`
    )
    .all(weekStart) as Array<{ client_id: string; n: number }>;
  const wins = db
    .prepare(
      `SELECT client_id, COUNT(*) AS n
       FROM snapshot_wins
       WHERE week_start = ?
       GROUP BY client_id`
    )
    .all(weekStart) as Array<{ client_id: string; n: number }>;
  const out = new Map<string, { tasks: number; wins: number }>();
  const slot = (id: string) => {
    let row = out.get(id);
    if (!row) {
      row = { tasks: 0, wins: 0 };
      out.set(id, row);
    }
    return row;
  };
  for (const row of tasks) slot(row.client_id).tasks = row.n;
  for (const row of wins) slot(row.client_id).wins = row.n;
  return out;
}

/** Allowlisted accounts enriched for the client-selection card grid. */
export function listAccountPickerCards(): SnapshotAccountPickerCard[] {
  const activity = snapshotWeekActivity(currentWeek());
  return listAccounts().map((account) => {
    const week = activity.get(account.id) || { tasks: 0, wins: 0 };
    return {
      id: account.id,
      name: account.name,
      tasks_started: week.tasks,
      wins: week.wins,
      logo_url: resolveClientLogoUrl(account),
      website: account.website,
      category: pickerCategory(account),
    };
  });
}

export function getAccount(id: string): RevClient | null {
  return (
    (getDb()
      .prepare(`SELECT * FROM rev_clients WHERE id = ?`)
      .get(id) as RevClient | undefined) || null
  );
}

/** Team-facing snapshot only: allowlisted accounts. Other clients still exist. */
export function getVisibleSnapshotAccount(id: string): RevClient | null {
  const acct = getAccount(id);
  if (!acct || !isSnapshotEnrolled(acct.id)) return null;
  return acct;
}

// Accounts are created via the same flow as revenue clients
// (createRevClient in ./revenue) — there is only one "add client" form.

// Returns the account's share token, creating one on first request.
export function getOrCreateToken(id: string): string | null {
  const acct = getAccount(id);
  if (!acct) return null;
  if (acct.snapshot_token) return acct.snapshot_token;
  const token = nanoid(24);
  getDb()
    .prepare(`UPDATE rev_clients SET snapshot_token = ? WHERE id = ?`)
    .run(token, id);
  return token;
}

export function rotateToken(id: string): string | null {
  if (!getAccount(id)) return null;
  const token = nanoid(24);
  getDb()
    .prepare(`UPDATE rev_clients SET snapshot_token = ? WHERE id = ?`)
    .run(token, id);
  return token;
}

export function getAccountByToken(token: string): RevClient | null {
  return (
    (getDb()
      .prepare(`SELECT * FROM rev_clients WHERE snapshot_token = ?`)
      .get(token) as RevClient | undefined) || null
  );
}

export function snapshotLaunchDateFor(account: RevClient): string | null {
  return resolveSnapshotLaunchDate(account);
}

export function setSnapshotLaunchDate(
  clientId: string,
  launchDate: string | null,
  opts?: { contractMonths?: number }
): { launchDate: string | null; contractStart: string | null; contractEnd: string | null } | null {
  const acct = getAccount(clientId);
  if (!acct) return null;
  const value = launchDate && /^\d{4}-\d{2}-\d{2}$/.test(launchDate) ? launchDate : null;
  const months =
    typeof opts?.contractMonths === "number" && opts.contractMonths > 0
      ? Math.floor(opts.contractMonths)
      : 0;
  const contractStart = value && months ? value : acct.contract_start;
  const contractEnd = value && months ? addCalendarMonths(value, months) : acct.contract_end;
  getDb()
    .prepare(
      `UPDATE rev_clients
          SET snapshot_launch_date = ?, contract_start = ?, contract_end = ?, updated_at = ?
        WHERE id = ?`
    )
    .run(value, contractStart, contractEnd, nowIso(), clientId);
  const next = getAccount(clientId)!;
  return {
    launchDate: snapshotLaunchDateFor(next),
    contractStart: next.contract_start,
    contractEnd: next.contract_end,
  };
}

/* -------------------------------------------------------- deliverables */

/**
 * A client's active deliverables.
 *
 * `team` narrows the list to what that specialist owns. Untagged rows are
 * classified from category/name (see snapshot-fill): a blank team on "Blog
 * posts" is still SEO work, and strategy / brand / production are Client
 * Services while ads are Ads. Pass no team to see all of them, which is what
 * account managers and the owner get from the API.
 */
export function listDeliverables(
  clientId: string,
  opts?: { team?: string | null }
): SnapshotDeliverable[] {
  const rows = getDb()
    .prepare(
      `SELECT * FROM snapshot_deliverables
       WHERE client_id = ? AND active = 1
       ORDER BY sort_order ASC, created_at ASC`
    )
    .all(clientId) as SnapshotDeliverable[];
  return scopeDeliverables(rows, opts?.team);
}

function scopeDeliverables<T extends { team: string; category: string; name: string }>(
  rows: T[],
  team?: string | null
): T[] {
  if (!team || !isTeam(team)) return rows;
  return rows.filter((row) =>
    deliverableVisibleTo({ team: row.team, category: row.category, name: row.name }, team)
  );
}

export function createDeliverable(input: {
  clientId: string;
  category: string;
  name: string;
  cadence: string;
  kind?: DeliverableKind;
  cadenceUnit?: CadenceUnit;
  dueDate?: string | null;
  team?: string;
}): SnapshotDeliverable {
  const db = getDb();
  const id = nanoid(12);
  const ts = nowIso();
  const max = db
    .prepare(
      `SELECT COALESCE(MAX(sort_order), -1) AS m FROM snapshot_deliverables WHERE client_id = ?`
    )
    .get(input.clientId) as { m: number };
  const kind = inferDeliverableKind(input.name, input.cadence, input.kind);
  const category = input.category.trim();
  const name = input.name.trim();
  const team =
    teamToStore({
      team: isTeam(input.team) ? input.team : "",
      category,
      name,
    }) || "";
  db.prepare(
    `INSERT INTO snapshot_deliverables
      (id, client_id, category, team, name, cadence, kind, cadence_unit, due_date, sort_order, active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
  ).run(
    id,
    input.clientId,
    category,
    team,
    name,
    inferDeliverableCadenceLabel(input.name, input.cadence.trim(), kind),
    kind,
    normCadenceUnit(input.cadenceUnit),
    input.dueDate || null,
    max.m + 1,
    ts,
    ts
  );
  return db
    .prepare(`SELECT * FROM snapshot_deliverables WHERE id = ?`)
    .get(id) as SnapshotDeliverable;
}

export function getDeliverable(id: string): SnapshotDeliverable | null {
  return (
    (getDb()
      .prepare(`SELECT * FROM snapshot_deliverables WHERE id = ?`)
      .get(id) as SnapshotDeliverable | undefined) || null
  );
}

export function updateDeliverable(
  id: string,
  updates: Partial<{
    category: string;
    name: string;
    cadence: string;
    kind: DeliverableKind;
    cadenceUnit: CadenceUnit;
    dueDate: string | null;
    sortOrder: number;
    team: string;
  }>
): SnapshotDeliverable | null {
  const existing = getDeliverable(id);
  if (!existing) return null;
  const name = updates.name?.trim() ?? existing.name;
  const category = updates.category?.trim() ?? existing.category;
  const rawCadence = updates.cadence?.trim() ?? existing.cadence;
  const kind = inferDeliverableKind(
    name,
    rawCadence,
    updates.kind ? normKind(updates.kind) : existing.kind
  );
  const cadence = inferDeliverableCadenceLabel(name, rawCadence, kind);
  let team: string;
  if (updates.team !== undefined) {
    // Explicit team edit: strategy/ads categories still force their department;
    // clearing to blank otherwise stays Unassigned.
    const forced = forcedDepartmentTeam(category, name);
    if (forced) team = forced;
    else if (isTeam(updates.team)) team = updates.team;
    else team = "";
  } else {
    const resolved = teamToStore({
      team: existing.team,
      category,
      name,
    });
    team = resolved || existing.team;
  }
  getDb()
    .prepare(
      `UPDATE snapshot_deliverables
       SET category = ?, team = ?, name = ?, cadence = ?, kind = ?, cadence_unit = ?, due_date = ?, sort_order = ?, updated_at = ?
       WHERE id = ?`
    )
    .run(
      category,
      team,
      name,
      cadence,
      kind,
      updates.cadenceUnit ? normCadenceUnit(updates.cadenceUnit) : existing.cadence_unit,
      updates.dueDate !== undefined ? updates.dueDate || null : existing.due_date,
      updates.sortOrder ?? existing.sort_order,
      nowIso(),
      id
    );
  return getDeliverable(id);
}

/**
 * Write inferred owning teams onto blank (or wrongly tagged strategy/ads)
 * deliverables so Setup shows Client Services / Ads instead of Unassigned.
 */
export function backfillDeliverableTeams(clientId?: string): number {
  const db = getDb();
  const rows = (
    clientId
      ? db
          .prepare(
            `SELECT * FROM snapshot_deliverables WHERE active = 1 AND client_id = ?`
          )
          .all(clientId)
      : db.prepare(`SELECT * FROM snapshot_deliverables WHERE active = 1`).all()
  ) as SnapshotDeliverable[];

  let updated = 0;
  const stamp = nowIso();
  const write = db.prepare(
    `UPDATE snapshot_deliverables SET team = ?, updated_at = ? WHERE id = ?`
  );
  for (const row of rows) {
    const next = teamToStore({
      team: row.team,
      category: row.category,
      name: row.name,
    });
    if (!next || next === row.team) continue;
    write.run(next, stamp, row.id);
    updated += 1;
  }
  return updated;
}

// Soft-delete so historical entries stay intact.
export function deleteDeliverable(id: string): boolean {
  return (
    getDb()
      .prepare(`UPDATE snapshot_deliverables SET active = 0 WHERE id = ?`)
      .run(id).changes > 0
  );
}

/* ------------------------------------------------------------- entries */

// A deliverable joined with its entry for the period the given week falls
// in (defaults when the team hasn't logged anything for that period yet).
// Later weeks still show the latest status. Everything else is new each week:
// what we did, next steps, notes, who logged it, linked Basecamp to-dos, and
// the logged date range stay on the week they were written. That includes
// one-time deliverables.
export interface SnapshotBasecampTodoLink {
  id: string;
  projectId: string;
  title: string;
  url: string;
  completedAt: string;
}

export interface WeekRow {
  deliverable_id: string;
  category: string;
  team: string;
  name: string;
  cadence: string;
  kind: DeliverableKind;
  cadence_unit: CadenceUnit;
  due_date: string | null;
  period_start: string;
  /** Monday the matching entry is filed under. Empty when nobody has logged yet. */
  week_start: string;
  created_at: string;
  status: SnapshotStatus;
  work_done: string;
  next_steps: string;
  notes: string;
  // Who last logged this and when. Both empty for a period nobody has touched.
  // Team-side only: the client-facing page never shows internal names.
  logged_by: string;
  updated_at: string;
  // Basecamp to-dos linked as the record of what happened. The single
  // basecamp_todo_* fields mirror the first link so older readers still work.
  basecamp_todos: SnapshotBasecampTodoLink[];
  basecamp_todo_id: string;
  basecamp_project_id: string;
  basecamp_todo_title: string;
  basecamp_todo_url: string;
  basecamp_todo_completed_at: string;
  /** Inclusive start of the optional logged date range. Empty when unset. */
  logged_from: string;
  /** Inclusive end. Empty when the log is a single day or unset. */
  logged_to: string;
}

function todoLinkFromRaw(raw: unknown): SnapshotBasecampTodoLink | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = typeof o.id === "string" ? o.id.trim() : "";
  const projectId = typeof o.projectId === "string" ? o.projectId.trim() : "";
  const title = typeof o.title === "string" ? o.title.trim() : "";
  if (!id || !projectId || !title) return null;
  return {
    id,
    projectId,
    title,
    url: typeof o.url === "string" ? o.url.trim() : "",
    completedAt: typeof o.completedAt === "string" ? o.completedAt.trim() : "",
  };
}

export function snapshotTodosFromStored(
  raw: string | null | undefined,
  legacy?: {
    basecamp_todo_id?: string | null;
    basecamp_project_id?: string | null;
    basecamp_todo_title?: string | null;
    basecamp_todo_url?: string | null;
    basecamp_todo_completed_at?: string | null;
  }
): SnapshotBasecampTodoLink[] {
  if (raw && raw.trim()) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        const todos = parsed
          .map(todoLinkFromRaw)
          .filter((t): t is SnapshotBasecampTodoLink => Boolean(t));
        const seen = new Set<string>();
        const unique = todos.filter((t) => {
          if (seen.has(t.id)) return false;
          seen.add(t.id);
          return true;
        });
        if (unique.length) return unique;
      }
    } catch {
      // Fall through to the single-column link written before lists existed.
    }
  }
  const id = (legacy?.basecamp_todo_id || "").trim();
  const title = (legacy?.basecamp_todo_title || "").trim();
  const projectId = (legacy?.basecamp_project_id || "").trim();
  if (!id || !title || !projectId) return [];
  return [
    {
      id,
      projectId,
      title,
      url: (legacy?.basecamp_todo_url || "").trim(),
      completedAt: (legacy?.basecamp_todo_completed_at || "").trim(),
    },
  ];
}

function legacyTodoFields(todos: SnapshotBasecampTodoLink[]) {
  const first = todos[0];
  return {
    basecamp_todos_json: JSON.stringify(todos),
    basecamp_todo_id: first?.id ?? "",
    basecamp_project_id: first?.projectId ?? "",
    basecamp_todo_title: first?.title ?? "",
    basecamp_todo_url: first?.url ?? "",
    basecamp_todo_completed_at: first?.completedAt ?? "",
  };
}

function normalizeTodoList(
  todos: SnapshotBasecampTodoLink[] | null | undefined
): SnapshotBasecampTodoLink[] {
  if (!todos?.length) return [];
  const seen = new Set<string>();
  const out: SnapshotBasecampTodoLink[] = [];
  for (const raw of todos) {
    const todo = todoLinkFromRaw(raw);
    if (!todo || seen.has(todo.id)) continue;
    seen.add(todo.id);
    out.push(todo);
  }
  return out;
}

function resolveNextTodos(
  input: {
    basecampTodo?: SnapshotBasecampTodoLink | null;
    basecampTodos?: SnapshotBasecampTodoLink[] | null;
  },
  linkSource:
    | {
        basecamp_todos?: string | null;
        basecamp_todo_id?: string | null;
        basecamp_project_id?: string | null;
        basecamp_todo_title?: string | null;
        basecamp_todo_url?: string | null;
        basecamp_todo_completed_at?: string | null;
      }
    | undefined
): SnapshotBasecampTodoLink[] {
  if (input.basecampTodos !== undefined) return normalizeTodoList(input.basecampTodos);
  if (input.basecampTodo !== undefined) {
    return input.basecampTodo === null ? [] : normalizeTodoList([input.basecampTodo]);
  }
  return snapshotTodosFromStored(linkSource?.basecamp_todos, linkSource);
}

function resolveLoggedRange(
  range: { from: string; to: string } | null | undefined,
  source: { logged_from?: string | null; logged_to?: string | null } | undefined
): { from: string; to: string } {
  if (range === undefined) {
    return {
      from: (source?.logged_from || "").trim(),
      to: (source?.logged_to || "").trim(),
    };
  }
  if (range === null) return { from: "", to: "" };
  let from = range.from.trim();
  let to = range.to.trim();
  if (!from) return { from: "", to: "" };
  if (to && to < from) [from, to] = [to, from];
  if (to === from) to = "";
  return { from, to };
}

// Existing entries predate cadence_unit and are keyed by whichever literal
// Monday the team happened to be viewing — not necessarily a period-aligned
// date. Rather than rewrite that history, reads are range-based: "the latest
// entry logged anywhere inside this period" stands in for an exact-key match,
// so nothing pre-existing gets silently dropped or needs migrating.
//
// `team` scopes the rows the same way listDeliverables does, so the grid a person
// fills in matches the deliverable list they are allowed to manage. Without it
// the two disagreed: the editor showed every team's work while "Edit
// deliverables" showed only their own.
export function weekData(
  clientId: string,
  weekStart: string,
  opts?: { team?: string | null }
): WeekRow[] {
  const deliverables = scopeDeliverables(
    getDb()
      .prepare(
        `SELECT id, category, team, name, cadence, kind, cadence_unit, due_date
         FROM snapshot_deliverables
         WHERE client_id = ? AND active = 1
         ORDER BY sort_order ASC, created_at ASC`
      )
      .all(clientId) as Array<{
      id: string;
      category: string;
      team: string;
      name: string;
      cadence: string;
      kind: string;
      cadence_unit: string;
      due_date: string | null;
    }>,
    opts?.team
  );
  if (!deliverables.length) return [];

  const FIELDS = `week_start, created_at, status, work_done, next_steps, notes, logged_by, updated_at,
    basecamp_todo_id, basecamp_project_id, basecamp_todo_title, basecamp_todo_url, basecamp_todo_completed_at,
    basecamp_todos, logged_from, logged_to`;
  const exactStmt = getDb().prepare(
    `SELECT ${FIELDS} FROM snapshot_entries
     WHERE deliverable_id = ? AND week_start = ?`
  );
  // Ordered by when it was last written, not by which week it is filed under.
  // For a monthly item every week in the month shows the same entry, and the one
  // to show is the team's most recent edit — ordering by week_start meant an
  // update made while viewing an earlier week in the period was invisible.
  const rangeStmt = getDb().prepare(
    `SELECT ${FIELDS} FROM snapshot_entries
     WHERE deliverable_id = ? AND week_start >= ? AND week_start < ? AND week_start <= ?
     ORDER BY week_start DESC, updated_at DESC LIMIT 1`
  );
  const asOfStmt = getDb().prepare(
    `SELECT ${FIELDS} FROM snapshot_entries
     WHERE deliverable_id = ? AND week_start <= ?
     ORDER BY week_start DESC LIMIT 1`
  );

  return deliverables.map((d) => {
    const kind = normKind(d.kind);
    const cadence_unit = normCadenceUnit(d.cadence_unit);
    let e:
      | {
          week_start: string;
          created_at: string;
          status: SnapshotStatus;
          work_done: string;
          next_steps: string;
          notes: string;
          logged_by: string;
          updated_at: string;
          basecamp_todo_id: string;
          basecamp_project_id: string;
          basecamp_todo_title: string;
          basecamp_todo_url: string;
          basecamp_todo_completed_at: string;
          basecamp_todos: string;
          logged_from: string;
          logged_to: string;
        }
      | undefined;
    let period_start = "";

    if (kind === "one_time") {
      e = asOfStmt.get(d.id, weekStart) as typeof e;
    } else if (cadence_unit === "weekly") {
      period_start = weekStart;
      e = exactStmt.get(d.id, weekStart) as typeof e;
    } else {
      period_start = periodStartFor(cadence_unit, weekStart);
      const end = periodEndExclusiveFor(cadence_unit, weekStart);
      e = rangeStmt.get(d.id, period_start, end, weekStart) as typeof e;
    }

    const filedThisWeek = Boolean(e && e.week_start === weekStart);
    // A row filed on another week lends its status only.
    const statusOnly = Boolean(e) && !filedThisWeek;
    const blank = {
      basecamp_todos: [] as SnapshotBasecampTodoLink[],
      basecamp_todo_id: "",
      basecamp_project_id: "",
      basecamp_todo_title: "",
      basecamp_todo_url: "",
      basecamp_todo_completed_at: "",
      logged_from: "",
      logged_to: "",
    };
    const linked = e
      ? snapshotTodosFromStored(e.basecamp_todos, e)
      : [];
    const first = linked[0];

    return {
      deliverable_id: d.id,
      category: d.category,
      team: d.team || "",
      name: d.name,
      cadence: d.cadence,
      kind,
      cadence_unit,
      due_date: d.due_date || null,
      period_start,
      week_start: statusOnly ? "" : (e?.week_start ?? ""),
      created_at: statusOnly ? "" : (e?.created_at ?? ""),
      status: e?.status ?? "not_started",
      work_done: statusOnly ? "" : (e?.work_done ?? ""),
      next_steps: statusOnly ? "" : (e?.next_steps ?? ""),
      notes: statusOnly ? "" : (e?.notes ?? ""),
      logged_by: statusOnly ? "" : (e?.logged_by ?? ""),
      updated_at: statusOnly ? "" : (e?.updated_at ?? ""),
      ...(filedThisWeek && e
        ? {
            basecamp_todos: linked,
            basecamp_todo_id: first?.id ?? "",
            basecamp_project_id: first?.projectId ?? "",
            basecamp_todo_title: first?.title ?? "",
            basecamp_todo_url: first?.url ?? "",
            basecamp_todo_completed_at: first?.completedAt ?? "",
            logged_from: e.logged_from || "",
            logged_to: e.logged_to || "",
          }
        : blank),
    };
  });
}

export type DeskWeekRow = WeekRow & {
  client_id: string;
  client_name: string;
  launch_date: string | null;
  outreach_paused: boolean;
};

export type SnapshotDeskAccount = {
  id: string;
  name: string;
  launch_date: string | null;
  outreach_paused: boolean;
};

/**
 * Every enrolled snapshot account, for the team desk.
 *
 * This list is not narrowed by the viewer's team. Deliverable rows can still
 * be sliced for a specialist elsewhere; the department sections on the desk
 * are drawn for each of these accounts, including ones with no deliverables.
 */
export function listSnapshotDeskAccounts(): SnapshotDeskAccount[] {
  return listAccounts().map((account) => ({
    id: account.id,
    name: account.name,
    launch_date: snapshotLaunchDateFor(account),
    outreach_paused: Boolean(account.outreach_paused),
  }));
}

/** Wins filed on this Monday, for the client portal. Other weeks stay stored. */
export function winsForClientWeek(clientId: string, weekStart: string): SnapshotWin[] {
  return listWins(clientId).filter((win) => win.week_start === weekStart);
}

/** Every allowlisted client's week rows, for the company-wide fill desk. */
export function weekDesk(
  weekStart: string,
  opts?: { team?: string | null }
): DeskWeekRow[] {
  const out: DeskWeekRow[] = [];
  for (const account of listAccounts()) {
    const launch_date = snapshotLaunchDateFor(account);
    for (const row of weekData(account.id, weekStart, opts)) {
      out.push({
        ...row,
        client_id: account.id,
        client_name: account.name,
        launch_date,
        outreach_paused: Boolean(account.outreach_paused),
      });
    }
  }
  out.sort((a, b) => {
    const byClient = a.client_name.localeCompare(b.client_name, undefined, {
      sensitivity: "base",
    });
    if (byClient) return byClient;
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });
  return out;
}

export function behindItemsForDesk(): BehindItem[] {
  return listAccounts().flatMap((account) => behindDeliverablesForClient(account.id));
}

export function behindDeliverableIdsForDesk(): string[] {
  return behindItemsForDesk().map((item) => item.deliverable_id);
}

/** Six-month grid for backfilling deliverable progress from one page. */
export function backfillGridData(
  clientId: string,
  opts?: { team?: string | null; endWeek?: string; weekCount?: number }
): { weeks: string[]; rows: BackfillRow[] } {
  const weeks = backfillWeekRange(opts?.endWeek, opts?.weekCount);
  if (!weeks.length) return { weeks: [], rows: [] };

  const deliverables = scopeDeliverables(
    getDb()
      .prepare(
        `SELECT id, category, team, name, cadence, kind, cadence_unit
         FROM snapshot_deliverables
         WHERE client_id = ? AND active = 1
         ORDER BY sort_order ASC, created_at ASC`
      )
      .all(clientId) as Array<{
      id: string;
      category: string;
      team: string;
      name: string;
      cadence: string;
      kind: string;
      cadence_unit: string;
    }>,
    opts?.team
  );
  if (!deliverables.length) return { weeks, rows: [] };

  const rangeStart = weeks[0];
  const rangeEnd = addWeeks(weeks[weeks.length - 1], 1);
  const ids = deliverables.map((d) => d.id);
  const placeholders = ids.map(() => "?").join(", ");

  const ranged = getDb()
    .prepare(
      `SELECT deliverable_id, week_start, status, work_done, next_steps, notes, logged_by, updated_at
       FROM snapshot_entries
       WHERE client_id = ? AND week_start >= ? AND week_start < ?
         AND deliverable_id IN (${placeholders})
       ORDER BY updated_at ASC, week_start ASC`
    )
    .all(clientId, rangeStart, rangeEnd, ...ids) as Array<{
    deliverable_id: string;
    week_start: string;
    status: SnapshotStatus;
    work_done: string;
    next_steps: string;
    notes: string;
    logged_by: string;
    updated_at: string;
  }>;

  const entryMap: BackfillEntryMap = new Map();
  for (const e of ranged) {
    const list = entryMap.get(e.deliverable_id) || [];
    list.push({
      week_start: e.week_start,
      status: normStatus(e.status),
      work_done: e.work_done,
      next_steps: e.next_steps,
      notes: e.notes,
      logged_by: e.logged_by,
      updated_at: e.updated_at,
    });
    entryMap.set(e.deliverable_id, list);
  }

  const lastWeek = weeks[weeks.length - 1];
  const rows: BackfillRow[] = deliverables.map((d) => {
    const kind = normKind(d.kind);
    const cadence_unit = normCadenceUnit(d.cadence_unit);
    const cells: BackfillCell[] = weeks.map((weekStart, i) => {
      const prev = i > 0 ? weeks[i - 1] : null;
      const editable = isPeriodAnchorWeek(
        kind,
        cadence_unit,
        weekStart,
        prev,
        weekStart === lastWeek
      );
      const fields = resolveBackfillCell(
        kind,
        cadence_unit,
        weekStart,
        entryMap,
        d.id
      );
      let period_start = "";
      if (kind === "one_time") period_start = "";
      else if (cadence_unit === "weekly") period_start = weekStart;
      else period_start = periodStartFor(cadence_unit, weekStart);

      return {
        week_start: weekStart,
        period_start,
        editable,
        ...fields,
      };
    });
    return {
      deliverable_id: d.id,
      category: d.category,
      team: d.team || "",
      name: d.name,
      cadence: d.cadence,
      kind,
      cadence_unit,
      cells,
    };
  });

  return { weeks, rows };
}

export function upsertEntry(input: {
  deliverableId: string;
  weekStart: string;
  /** Actual calendar date work happened; maps to the correct period/week key. */
  loggedFor?: string;
  status?: SnapshotStatus;
  workDone?: string;
  nextSteps?: string;
  notes?: string;
  /**
   * Actor tag from sessionActor. Undefined leaves whoever is already on the row,
   * which matters because the admin page saves one field at a time: a blur that
   * only changes "Next steps" must not blank out the author of the rest.
   */
  loggedBy?: string;
  /**
   * Completed Basecamp to-do linked as what happened. Undefined leaves the
   * existing link alone; null clears it; an object replaces the whole list
   * with that one to-do. Prefer basecampTodos when linking more than one.
   */
  basecampTodo?: SnapshotBasecampTodoLink | null;
  /**
   * Full set of linked to-dos for this week. Undefined leaves them alone;
   * null or [] clears them. Wins over basecampTodo when both are sent.
   */
  basecampTodos?: SnapshotBasecampTodoLink[] | null;
  /**
   * Optional logged date range. Undefined leaves the stored range alone;
   * null clears it. `to` empty means a single day.
   */
  loggedRange?: { from: string; to: string } | null;
}): SnapshotEntryResult {
  const deliverable = getDeliverable(input.deliverableId);
  if (!deliverable) return { ok: false };
  const db = getDb();
  const ts = nowIso();

  // A write lands on the week being edited:
  //
  //   - Weekly items are one row per Monday.
  //   - Monthly, quarterly, and one-time items still *read* the latest status,
  //     but a write on a later week inserts its own row. Typed fields from an
  //     earlier week are not copied onto it, and are not rewritten.
  const kind = normKind(deliverable.kind);
  const unit = normCadenceUnit(deliverable.cadence_unit);
  const isOneTime = kind === "one_time";
  const periodKeyed = !isOneTime && unit !== "weekly";
  const anchor = (input.loggedFor || input.weekStart).trim();
  let writeKey = weekOfYmd(anchor);
  // Mondays of the week that contains the 1st can fall in the prior month.
  // Keep the row inside the period so later weeks and contract scoring still
  // find it, without filing it under week 1 of the previous month.
  if (periodKeyed) {
    const pStart = periodStartFor(unit, anchor);
    const pEnd = periodEndExclusiveFor(unit, anchor);
    if (writeKey < pStart) writeKey = pStart;
    else if (writeKey >= pEnd) writeKey = weekOfYmd(addWeeks(pEnd, -1));
  }

  type Existing = {
    id: string;
    week_start: string;
    status: SnapshotStatus;
    work_done: string;
    next_steps: string;
    notes: string;
    logged_by: string;
    basecamp_todo_id: string;
    basecamp_project_id: string;
    basecamp_todo_title: string;
    basecamp_todo_url: string;
    basecamp_todo_completed_at: string;
    basecamp_todos: string;
    logged_from: string;
    logged_to: string;
    sent_for_approval_at?: string | null;
  };

  const exact = db
    .prepare(
      `SELECT * FROM snapshot_entries WHERE deliverable_id = ? AND week_start = ?`
    )
    .get(input.deliverableId, writeKey) as Existing | undefined;

  const existing: Existing | undefined = exact;
  let inherit: Existing | undefined;

  if (isOneTime && !existing) {
    // Status can come from an earlier week. The text stays there.
    inherit = db
      .prepare(
        `SELECT * FROM snapshot_entries
         WHERE deliverable_id = ? AND week_start < ?
         ORDER BY week_start DESC LIMIT 1`
      )
      .get(input.deliverableId, writeKey) as Existing | undefined;
  } else if (!existing && periodKeyed) {
    inherit = db
      .prepare(
        `SELECT * FROM snapshot_entries
         WHERE deliverable_id = ? AND week_start >= ? AND week_start < ?
           AND week_start < ?
         ORDER BY week_start DESC, updated_at DESC LIMIT 1`
      )
      .get(
        input.deliverableId,
        periodStartFor(unit, anchor),
        periodEndExclusiveFor(unit, anchor),
        writeKey
      ) as Existing | undefined;
  }

  const source = existing ?? inherit;
  // A new week in the period inherits status only. Text, author, linked
  // to-dos, and the logged date range stay on the week they were written.
  const freshWeek = Boolean(inherit && !existing);
  const textSource = freshWeek ? undefined : source;
  const linkSource = freshWeek ? undefined : source;
  const nextTodos = resolveNextTodos(input, linkSource);
  const linkFields = legacyTodoFields(nextTodos);
  const dateSource = freshWeek ? undefined : source;
  const loggedDates = resolveLoggedRange(input.loggedRange, dateSource);

  const merged = {
    status: normStatus(input.status ?? source?.status ?? "not_started"),
    work_done: input.workDone ?? textSource?.work_done ?? "",
    next_steps: input.nextSteps ?? textSource?.next_steps ?? "",
    notes: input.notes ?? textSource?.notes ?? "",
    // The last person to touch the row owns it. An undefined loggedBy is a caller
    // with no session (a seed script), which must not erase a real name.
    logged_by: input.loggedBy ?? textSource?.logged_by ?? "",
    ...linkFields,
    logged_from: loggedDates.from,
    logged_to: loggedDates.to,
  };
  const priorStamp = (
    existing?.sent_for_approval_at ||
    inherit?.sent_for_approval_at ||
    ""
  ).trim();
  const sentForApprovalAt =
    priorStamp ||
    (countsAsDeliverableMet({ status: merged.status, sentForApprovalAt: null }) ? ts : "");

  if (existing) {
    db.prepare(
      `UPDATE snapshot_entries
       SET week_start = ?, status = ?, work_done = ?, next_steps = ?, notes = ?, logged_by = ?,
           basecamp_todo_id = ?, basecamp_project_id = ?, basecamp_todo_title = ?,
           basecamp_todo_url = ?, basecamp_todo_completed_at = ?, basecamp_todos = ?,
           logged_from = ?, logged_to = ?, sent_for_approval_at = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      writeKey,
      merged.status,
      merged.work_done,
      merged.next_steps,
      merged.notes,
      merged.logged_by,
      merged.basecamp_todo_id,
      merged.basecamp_project_id,
      merged.basecamp_todo_title,
      merged.basecamp_todo_url,
      merged.basecamp_todo_completed_at,
      merged.basecamp_todos_json,
      merged.logged_from,
      merged.logged_to,
      sentForApprovalAt || null,
      ts,
      existing.id
    );
  } else {
    db.prepare(
      `INSERT INTO snapshot_entries
        (id, deliverable_id, client_id, week_start, status, work_done, next_steps, notes, logged_by,
         basecamp_todo_id, basecamp_project_id, basecamp_todo_title, basecamp_todo_url,
         basecamp_todo_completed_at, basecamp_todos, logged_from, logged_to, sent_for_approval_at,
         created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      nanoid(12),
      input.deliverableId,
      deliverable.client_id,
      writeKey,
      merged.status,
      merged.work_done,
      merged.next_steps,
      merged.notes,
      merged.logged_by,
      merged.basecamp_todo_id,
      merged.basecamp_project_id,
      merged.basecamp_todo_title,
      merged.basecamp_todo_url,
      merged.basecamp_todo_completed_at,
      merged.basecamp_todos_json,
      merged.logged_from,
      merged.logged_to,
      sentForApprovalAt || null,
      ts,
      ts
    );
  }
  return {
    ok: true,
    clientId: deliverable.client_id,
    loggedBy: merged.logged_by,
    updatedAt: ts,
  };
}

export type CatchUpResult =
  | { ok: false; error: "not_found" | "one_time" | "empty_range" }
  | {
      ok: true;
      clientId: string;
      marked: number;
      skipped: number;
      periods: Array<{ periodStart: string; action: "marked" | "skipped" }>;
    };

/**
 * Mark every due period in a date range completed. Monthly volume (4 meetings,
 * 8 hours, etc.) is still one row per month — this does not invent extra
 * meeting rows. Periods already completed, shared, approved, scheduled, or
 * canceled are left alone.
 */
export function catchUpDeliverable(input: {
  deliverableId: string;
  from: string;
  to: string;
  today?: string;
  loggedBy?: string;
}): CatchUpResult {
  const deliverable = getDeliverable(input.deliverableId);
  if (!deliverable) return { ok: false, error: "not_found" };
  const kind = normKind(deliverable.kind);
  if (kind === "one_time") return { ok: false, error: "one_time" };
  const unit = normCadenceUnit(deliverable.cadence_unit);
  const today = input.today ?? todayYmd();
  const account = getAccount(deliverable.client_id);
  const launchYmd = account ? snapshotLaunchDateFor(account) : null;
  const periods = catchUpPeriods({
    kind,
    unit,
    fromYmd: input.from,
    toYmd: input.to,
    today,
    launchYmd,
  });
  if (periods.length === 0) return { ok: false, error: "empty_range" };

  const db = getDb();
  const first = periods[0].periodStart;
  const lastEnd = periodEndExclusiveFor(unit, periods[periods.length - 1].periodStart);
  const existing = db
    .prepare(
      `SELECT week_start, status, sent_for_approval_at FROM snapshot_entries
       WHERE deliverable_id = ? AND week_start >= ? AND week_start < ?`
    )
    .all(input.deliverableId, first, lastEnd) as Array<{
    week_start: string;
    status: string;
    sent_for_approval_at: string | null;
  }>;

  const doneInPeriod = (periodStart: string): boolean => {
    const end = periodEndExclusiveFor(unit, periodStart);
    return existing.some(
      (e) =>
        e.week_start >= periodStart &&
        e.week_start < end &&
        (normStatus(e.status) === "canceled" ||
          countsAsDeliverableMet({
            status: e.status,
            sentForApprovalAt: e.sent_for_approval_at,
          }))
    );
  };

  const results: Array<{ periodStart: string; action: "marked" | "skipped" }> = [];
  for (const p of periods) {
    if (doneInPeriod(p.periodStart)) {
      results.push({ periodStart: p.periodStart, action: "skipped" });
      continue;
    }
    upsertEntry({
      deliverableId: input.deliverableId,
      weekStart: weekOfYmd(p.loggedFor),
      loggedFor: p.loggedFor,
      status: "completed",
      loggedBy: input.loggedBy,
    });
    results.push({ periodStart: p.periodStart, action: "marked" });
  }

  return {
    ok: true,
    clientId: deliverable.client_id,
    marked: results.filter((r) => r.action === "marked").length,
    skipped: results.filter((r) => r.action === "skipped").length,
    periods: results,
  };
}

interface SnapshotEntryResult {
  ok: boolean;
  clientId?: string;
  /** Actor tag now on the row, so a caller can reflect it without re-reading. */
  loggedBy?: string;
  updatedAt?: string;
}

export interface SnapshotProgressResetCounts {
  entries: number;
  wins: number;
  leads: number;
  metrics: number;
  revenueReports: number;
  outreach: number;
}

/** What clearSnapshotFillProgress removed or would remove. Deliverables are never touched. */
export interface ClearSnapshotProgressResult extends SnapshotProgressResetCounts {
  clientId: string | null;
  dryRun: boolean;
  deliverablesKept: number;
}

function countSnapshotProgress(db: ReturnType<typeof getDb>, clientIds: string[]) {
  if (!clientIds.length) {
    return {
      entries: 0,
      wins: 0,
      leads: 0,
      metrics: 0,
      revenueReports: 0,
      outreach: 0,
    } satisfies SnapshotProgressResetCounts;
  }
  const placeholders = clientIds.map(() => "?").join(", ");
  const count = (table: string) =>
    (
      db
        .prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE client_id IN (${placeholders})`)
        .get(...clientIds) as { n: number }
    ).n;
  return {
    entries: count("snapshot_entries"),
    wins: count("snapshot_wins"),
    leads: count("snapshot_leads"),
    metrics: count("snapshot_metrics"),
    revenueReports: count("snapshot_revenue_reports"),
    outreach: count("snapshot_outreach"),
  };
}

function deleteSnapshotProgress(
  db: ReturnType<typeof getDb>,
  clientIds: string[],
  dryRun: boolean
): SnapshotProgressResetCounts {
  const deleted = countSnapshotProgress(db, clientIds);
  if (dryRun || !clientIds.length) return deleted;

  const placeholders = clientIds.map(() => "?").join(", ");
  db.exec("BEGIN");
  try {
    db.prepare(`DELETE FROM snapshot_entries WHERE client_id IN (${placeholders})`).run(...clientIds);
    db.prepare(`DELETE FROM snapshot_wins WHERE client_id IN (${placeholders})`).run(...clientIds);
    db.prepare(`DELETE FROM snapshot_leads WHERE client_id IN (${placeholders})`).run(...clientIds);
    db.prepare(`DELETE FROM snapshot_metrics WHERE client_id IN (${placeholders})`).run(...clientIds);
    db.prepare(`DELETE FROM snapshot_revenue_reports WHERE client_id IN (${placeholders})`).run(
      ...clientIds
    );
    db.prepare(`DELETE FROM snapshot_outreach WHERE client_id IN (${placeholders})`).run(...clientIds);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return deleted;
}

/**
 * Wipe fill progress while keeping contracted deliverable definitions.
 *
 * Clears entries, wins, leads, metrics, client revenue reports, and weekly
 * outreach logs. Does not touch snapshot_deliverables or share tokens.
 *
 * Without clientId this clears every account — prefer resetSnapshotProgress
 * for the allowlisted production wipe.
 */
export function clearSnapshotFillProgress(opts?: {
  clientId?: string;
  dryRun?: boolean;
}): ClearSnapshotProgressResult {
  const db = getDb();
  const clientId = opts?.clientId?.trim() || null;
  const dryRun = opts?.dryRun ?? false;
  const clientIds = clientId
    ? [clientId]
    : (
        db
          .prepare(`SELECT id FROM rev_clients WHERE active = 1 AND archived_at IS NULL`)
          .all() as Array<{ id: string }>
      ).map((row) => row.id);

  const deleted = deleteSnapshotProgress(db, clientIds, dryRun);
  const deliverablesKept = clientId
    ? (
        db
          .prepare(
            `SELECT COUNT(*) AS n FROM snapshot_deliverables WHERE active = 1 AND client_id = ?`
          )
          .get(clientId) as { n: number }
      ).n
    : (
        db
          .prepare(`SELECT COUNT(*) AS n FROM snapshot_deliverables WHERE active = 1`)
          .get() as { n: number }
      ).n;

  return { clientId, dryRun, deliverablesKept, ...deleted };
}

/* --------------------------------------------------------------- wins */

export function listWins(clientId: string): SnapshotWin[] {
  return getDb()
    .prepare(
      `SELECT * FROM snapshot_wins WHERE client_id = ?
       ORDER BY (happened_on = '') ASC, happened_on DESC, created_at DESC`
    )
    .all(clientId) as SnapshotWin[];
}

export function addWin(input: {
  clientId: string;
  body: string;
  happenedOn?: string;
  weekStart?: string;
  loggedBy?: string;
}): SnapshotWin {
  const db = getDb();
  const id = nanoid(12);
  const ts = nowIso();
  const happenedOn = (input.happenedOn || "").trim();
  const weekStart =
    (input.weekStart && /^\d{4}-\d{2}-\d{2}$/.test(input.weekStart)
      ? weekOfYmd(input.weekStart)
      : "") ||
    (happenedOn ? weekOfYmd(happenedOn) : weekOfYmd(ts.slice(0, 10)));
  db.prepare(
    `INSERT INTO snapshot_wins (id, client_id, body, happened_on, week_start, logged_by, sort_order, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
  ).run(
    id,
    input.clientId,
    input.body.trim(),
    happenedOn,
    weekStart,
    input.loggedBy || "",
    ts
  );
  return db.prepare(`SELECT * FROM snapshot_wins WHERE id = ?`).get(id) as SnapshotWin;
}

export function weekWins(weekStart: string): SnapshotWin[] {
  return getDb()
    .prepare(
      `SELECT * FROM snapshot_wins WHERE week_start = ?
       ORDER BY created_at ASC`
    )
    .all(weekStart) as SnapshotWin[];
}

export function deleteWin(id: string): boolean {
  return getDb().prepare(`DELETE FROM snapshot_wins WHERE id = ?`).run(id).changes > 0;
}

/**
 * Change a win that was already saved. The week stays put unless a new
 * happened-on date is sent, which is filed the same way a new win is.
 * Sent email and Basecamp posts are not rewritten.
 */
export function updateWin(
  id: string,
  input: { body: string; happenedOn?: string }
): { ok: true; win: SnapshotWin } | { ok: false; error: "not_found" | "empty" } {
  const db = getDb();
  const existing = db.prepare(`SELECT * FROM snapshot_wins WHERE id = ?`).get(id) as
    | SnapshotWin
    | undefined;
  if (!existing) return { ok: false, error: "not_found" };
  const body = input.body.trim();
  if (!body) return { ok: false, error: "empty" };
  let happenedOn = existing.happened_on;
  let weekStart = existing.week_start;
  if (input.happenedOn !== undefined) {
    happenedOn = input.happenedOn.trim();
    if (happenedOn) weekStart = weekOfYmd(happenedOn);
  }
  db.prepare(`UPDATE snapshot_wins SET body = ?, happened_on = ?, week_start = ? WHERE id = ?`).run(
    body,
    happenedOn,
    weekStart,
    id
  );
  return {
    ok: true,
    win: db.prepare(`SELECT * FROM snapshot_wins WHERE id = ?`).get(id) as SnapshotWin,
  };
}

/* --------------------------------------------------------------- leads */

const LEAD_SOURCES: LeadSource[] = ["form", "call", "other"];
function normSource(v: unknown): LeadSource {
  return LEAD_SOURCES.includes(v as LeadSource) ? (v as LeadSource) : "form";
}

const LEAD_CONVERTED: LeadConverted[] = ["unknown", "yes", "no"];
function normConverted(v: unknown): LeadConverted {
  return LEAD_CONVERTED.includes(v as LeadConverted) ? (v as LeadConverted) : "unknown";
}

export const LEAD_SOURCE_OPTIONS: { value: LeadSource; label: string }[] = [
  { value: "form", label: "Filled a form" },
  { value: "call", label: "Called in" },
  { value: "other", label: "Other" },
];

/**
 * Leads for an account, newest first.
 *
 * Passing a week narrows to leads that came in during that week — the default
 * view on both sides. Omitting it returns every lead ever, which is what the
 * "show all" toggle asks for.
 */
export function listLeads(clientId: string, opts?: { week?: string }): SnapshotLead[] {
  const week = opts?.week;
  return getDb()
    .prepare(
      `SELECT * FROM snapshot_leads
       WHERE client_id = ? ${week ? "AND week_start = ?" : ""}
       ORDER BY received_on DESC, created_at DESC`
    )
    .all(...(week ? [clientId, week] : [clientId])) as SnapshotLead[];
}

// Weeks that have at least one lead, so the client-facing picker can jump
// straight to a week that actually has something in it.
export function weeksWithLeads(clientId: string): string[] {
  return (
    getDb()
      .prepare(
        `SELECT DISTINCT week_start FROM snapshot_leads WHERE client_id = ?
         ORDER BY week_start DESC`
      )
      .all(clientId) as Array<{ week_start: string }>
  ).map((r) => r.week_start);
}

export function getLead(id: string): SnapshotLead | null {
  return (
    (getDb()
      .prepare(`SELECT * FROM snapshot_leads WHERE id = ?`)
      .get(id) as SnapshotLead | undefined) || null
  );
}

export function addLead(input: {
  clientId: string;
  firstName: string;
  lastName?: string;
  email?: string;
  phone?: string;
  source?: LeadSource;
  receivedOn?: string;
  notes?: string;
}): SnapshotLead {
  const db = getDb();
  const id = nanoid(12);
  const ts = nowIso();
  const receivedOn = (input.receivedOn || "").trim() || todayYmd();
  db.prepare(
    `INSERT INTO snapshot_leads
      (id, client_id, first_name, last_name, email, phone, source, received_on,
       week_start, notes, converted, client_note, answered_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unknown', '', '', ?, ?)`
  ).run(
    id,
    input.clientId,
    input.firstName.trim(),
    (input.lastName || "").trim(),
    (input.email || "").trim(),
    (input.phone || "").trim(),
    normSource(input.source),
    receivedOn,
    weekOfYmd(receivedOn),
    (input.notes || "").trim(),
    ts,
    ts
  );
  return getLead(id)!;
}

export function updateLead(
  id: string,
  updates: Partial<{
    firstName: string;
    lastName: string;
    email: string;
    phone: string;
    source: LeadSource;
    receivedOn: string;
    notes: string;
  }>
): SnapshotLead | null {
  const existing = getLead(id);
  if (!existing) return null;
  // Moving the date moves the lead to that date's week, so the two can never
  // disagree about which week a lead belongs to.
  const receivedOn = updates.receivedOn?.trim() || existing.received_on;
  getDb()
    .prepare(
      `UPDATE snapshot_leads
       SET first_name = ?, last_name = ?, email = ?, phone = ?, source = ?,
           received_on = ?, week_start = ?, notes = ?, updated_at = ?
       WHERE id = ?`
    )
    .run(
      updates.firstName?.trim() ?? existing.first_name,
      updates.lastName?.trim() ?? existing.last_name,
      updates.email?.trim() ?? existing.email,
      updates.phone?.trim() ?? existing.phone,
      updates.source ? normSource(updates.source) : existing.source,
      receivedOn,
      weekOfYmd(receivedOn),
      updates.notes?.trim() ?? existing.notes,
      nowIso(),
      id
    );
  return getLead(id);
}

/**
 * Record the client's answer on a lead.
 *
 * Scoped to a client id because the caller is the public snapshot link: the
 * token proves which account the visitor may touch, and a lead from another
 * account must not be writable by passing its id.
 */
export function answerLead(
  clientId: string,
  leadId: string,
  converted: LeadConverted,
  clientNote?: string
): SnapshotLead | null {
  const lead = getLead(leadId);
  if (!lead || lead.client_id !== clientId) return null;
  const status = normConverted(converted);
  const ts = nowIso();
  getDb()
    .prepare(
      `UPDATE snapshot_leads
       SET converted = ?, client_note = ?, answered_at = ?, updated_at = ?
       WHERE id = ?`
    )
    .run(
      status,
      clientNote !== undefined ? clientNote.trim() : lead.client_note,
      // Clearing the answer back to "unknown" clears the timestamp too, so an
      // un-answered lead never looks like it was answered.
      status === "unknown" ? "" : ts,
      ts,
      leadId
    );
  return getLead(leadId);
}

export function deleteLead(id: string): boolean {
  return getDb().prepare(`DELETE FROM snapshot_leads WHERE id = ?`).run(id).changes > 0;
}

export interface LeadTally {
  total: number;
  converted: number;
  notConverted: number;
  unanswered: number;
}

export function leadTally(leads: SnapshotLead[]): LeadTally {
  return {
    total: leads.length,
    converted: leads.filter((l) => l.converted === "yes").length,
    notConverted: leads.filter((l) => l.converted === "no").length,
    unanswered: leads.filter((l) => l.converted === "unknown").length,
  };
}

/* ----------------------------------------------- client revenue reports */

/** The calendar month before the one containing `ymd`, as YYYY-MM. */
export function previousMonthOf(ymd: string): string {
  const [y, m] = ymd.split("-").map(Number);
  return m <= 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

export function getRevenueReport(
  clientId: string,
  month: string
): SnapshotRevenueReport | null {
  return (
    (getDb()
      .prepare(`SELECT * FROM snapshot_revenue_reports WHERE client_id = ? AND month = ?`)
      .get(clientId, month) as SnapshotRevenueReport | undefined) || null
  );
}

export function listRevenueReports(clientId: string): SnapshotRevenueReport[] {
  return getDb()
    .prepare(
      `SELECT * FROM snapshot_revenue_reports WHERE client_id = ?
       ORDER BY month DESC`
    )
    .all(clientId) as SnapshotRevenueReport[];
}

// A client revising their own number is normal — they close the books a week
// late, or they gave us a rough figure first. A revision reopens the report for
// review rather than keeping the old acceptance.
export function upsertRevenueReport(input: {
  clientId: string;
  month: string;
  amount: number;
  note?: string;
}): SnapshotRevenueReport {
  const db = getDb();
  const ts = nowIso();
  const existing = getRevenueReport(input.clientId, input.month);
  if (existing) {
    db.prepare(
      `UPDATE snapshot_revenue_reports
       SET amount = ?, note = ?, reported_at = ?, accepted_at = '', updated_at = ?
       WHERE id = ?`
    ).run(input.amount, (input.note ?? existing.note).trim(), ts, ts, existing.id);
    return getRevenueReport(input.clientId, input.month)!;
  }
  db.prepare(
    `INSERT INTO snapshot_revenue_reports
      (id, client_id, month, amount, note, reported_at, accepted_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, '', ?, ?)`
  ).run(
    nanoid(12),
    input.clientId,
    input.month,
    input.amount,
    (input.note || "").trim(),
    ts,
    ts,
    ts
  );
  return getRevenueReport(input.clientId, input.month)!;
}

export function markRevenueReportAccepted(id: string): SnapshotRevenueReport | null {
  const ts = nowIso();
  const changed = getDb()
    .prepare(`UPDATE snapshot_revenue_reports SET accepted_at = ?, updated_at = ? WHERE id = ?`)
    .run(ts, ts, id).changes;
  if (!changed) return null;
  return (
    (getDb()
      .prepare(`SELECT * FROM snapshot_revenue_reports WHERE id = ?`)
      .get(id) as SnapshotRevenueReport | undefined) || null
  );
}

export function deleteRevenueReport(id: string): boolean {
  return (
    getDb().prepare(`DELETE FROM snapshot_revenue_reports WHERE id = ?`).run(id).changes > 0
  );
}

export interface RevenueAsk {
  month: string; // YYYY-MM being asked about
  label: string; // "Jul 2026"
  amount: number | null; // what they already told us, or null
  reportedAt: string;
}

/**
 * Whether to ask this client for last month's revenue, and what they've said.
 *
 * The ask opens on the 1st and stays up until they answer, rather than living
 * only in the first week: a client who opens the link on the 14th is exactly
 * the client we never hear a number from. It closes as soon as they answer, and
 * never opens at all if we already have revenue for that month from our own
 * side — no point asking for something we can already see.
 *
 * `today` is injectable so this is testable without waiting for a month to turn.
 */
export function revenueAsk(clientId: string, today?: string): RevenueAsk | null {
  const month = previousMonthOf(today || todayYmd());
  const reported = getRevenueReport(clientId, month);
  if (reported) {
    // Still returned once answered so the page can confirm what we received.
    return {
      month,
      label: metricPeriodLabel(month),
      amount: reported.amount,
      reportedAt: reported.reported_at,
    };
  }
  const known = getDb()
    .prepare(`SELECT revenue FROM rev_metrics WHERE client_id = ? AND month = ?`)
    .get(clientId, month) as { revenue: number } | undefined;
  if (known && known.revenue > 0) return null;
  return { month, label: metricPeriodLabel(month), amount: null, reportedAt: "" };
}

/* ------------------------------------------------------- performance */

export interface MetricSeries {
  metric: string;
  unit: string;
  points: { period: string; value: number }[];
}

// All metric data points for an account, grouped into ordered series.
//
// Series are keyed case-insensitively so "Leads" and "leads" are one line on the
// chart rather than two, which is what a shift-key slip used to produce. The
// first spelling seen keeps its casing for the label.
export function metricsSeries(clientId: string): MetricSeries[] {
  const rows = getDb()
    .prepare(
      `SELECT * FROM snapshot_metrics WHERE client_id = ?
       ORDER BY sort_order ASC, metric ASC, period ASC`
    )
    .all(clientId) as SnapshotMetric[];
  const map = new Map<string, MetricSeries>();
  for (const r of rows) {
    const key = r.metric.trim().toLowerCase();
    let s = map.get(key);
    if (!s) {
      s = { metric: r.metric.trim(), unit: r.unit, points: [] };
      map.set(key, s);
    }
    if (r.unit && !s.unit) s.unit = r.unit;
    s.points.push({ period: r.period, value: r.value });
  }
  // Periods are canonical YYYY-MM, so sorting them as text is chronological.
  for (const s of map.values()) s.points.sort((a, b) => a.period.localeCompare(b.period));
  return Array.from(map.values());
}

export interface UpsertMetricResult {
  ok: boolean;
  error?: string;
  metric?: SnapshotMetric;
}

/**
 * Add or update one data point.
 *
 * An unreadable period is refused rather than stored as typed: a point the chart
 * cannot place is worse than a point that was never saved, because the first one
 * looks like it worked.
 *
 * Matching an existing point is case-insensitive on the metric name, so correcting
 * "leads" to "Leads" updates the series instead of forking it.
 */
export function upsertMetric(input: {
  clientId: string;
  metric: string;
  period: string;
  value: number;
  unit?: string;
  sortOrder?: number;
}): UpsertMetricResult {
  const db = getDb();
  const ts = nowIso();
  const metric = input.metric.trim();
  const period = normalizeMetricPeriod(input.period);

  if (!metric) return { ok: false, error: "A metric name is required." };
  if (!period) {
    return {
      ok: false,
      error: `Could not read "${input.period.trim()}" as a month. Use a month like 2026-04 or April 2026.`,
    };
  }
  if (!Number.isFinite(input.value)) {
    return { ok: false, error: "A numeric value is required." };
  }

  const existing = db
    .prepare(
      `SELECT * FROM snapshot_metrics
       WHERE client_id = ? AND lower(trim(metric)) = ? AND period = ?`
    )
    .get(input.clientId, metric.toLowerCase(), period) as SnapshotMetric | undefined;

  if (existing) {
    db.prepare(
      `UPDATE snapshot_metrics
       SET metric = ?, value = ?, unit = ?, sort_order = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      metric,
      input.value,
      input.unit ?? existing.unit,
      input.sortOrder ?? existing.sort_order,
      ts,
      existing.id
    );
    return {
      ok: true,
      metric: db
        .prepare(`SELECT * FROM snapshot_metrics WHERE id = ?`)
        .get(existing.id) as SnapshotMetric,
    };
  }

  const id = nanoid(12);
  db.prepare(
    `INSERT INTO snapshot_metrics
      (id, client_id, metric, period, value, unit, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.clientId,
    metric,
    period,
    input.value,
    (input.unit || "").trim(),
    input.sortOrder ?? 0,
    ts,
    ts
  );
  return {
    ok: true,
    metric: db.prepare(`SELECT * FROM snapshot_metrics WHERE id = ?`).get(id) as SnapshotMetric,
  };
}

export function deleteMetric(id: string): boolean {
  return getDb().prepare(`DELETE FROM snapshot_metrics WHERE id = ?`).run(id).changes > 0;
}

// Raw metric rows (with ids) for team-side management.
export function listMetricsRaw(clientId: string): SnapshotMetric[] {
  return getDb()
    .prepare(
      `SELECT * FROM snapshot_metrics WHERE client_id = ?
       ORDER BY metric ASC, period ASC`
    )
    .all(clientId) as SnapshotMetric[];
}

/* ------------------------------------------------ deliverable overview */

// The standing state of one contracted deliverable, rolled up across every
// period (not scoped to a single week like WeekRow).
export interface DeliverableOverview {
  deliverable_id: string;
  category: string;
  name: string;
  cadence: string;
  kind: DeliverableKind;
  cadence_unit: CadenceUnit;
  // For recurring items: the CURRENT period's status only — resets to
  // "not_started" once a new week/month/quarter starts with nothing logged
  // yet, even if the prior period was completed. For one-time items: sticky
  // forever once delivered (see completed_on below).
  status: SnapshotStatus;
  worked_ever: boolean; // has any work been logged in any period, ever
  last_work_done: string; // most recent non-empty "what we did", any period
  last_activity_week: string; // period key of the most recent entry, or ""
  completed_on: string; // for one-time items: the period it was delivered, or ""
  /**
   * True when this period's deliverable counts as met: sent for approval or
   * further along, including a revision after that send. Canceled is false.
   */
  met: boolean;
}

/** Finished for overdue + one-time rollup (includes canceled). Contract % uses met statuses. */
const DONE_STATUSES: SnapshotStatus[] = SNAPSHOT_BEHIND_DONE_STATUSES;

// All active deliverables for an account with their rolled-up status. Recurring
// items keep their configured order; one-time setup items that are done are
// sorted to the end so the client sees ongoing work first.
export function deliverableOverview(clientId: string): DeliverableOverview[] {
  const rows = getDb()
    .prepare(
      `SELECT d.id AS deliverable_id, d.category, d.name, d.cadence, d.kind, d.cadence_unit,
              d.sort_order, d.created_at AS d_created,
              e.week_start, e.status, e.work_done, e.sent_for_approval_at
       FROM snapshot_deliverables d
       LEFT JOIN snapshot_entries e ON e.deliverable_id = d.id
       WHERE d.client_id = ? AND d.active = 1
       ORDER BY d.sort_order ASC, d.created_at ASC, e.week_start ASC`
    )
    .all(clientId) as Array<{
    deliverable_id: string;
    category: string;
    name: string;
    cadence: string;
    kind: string;
    cadence_unit: string;
    sort_order: number;
    d_created: string;
    week_start: string | null;
    status: SnapshotStatus | null;
    work_done: string | null;
    sent_for_approval_at: string | null;
  }>;

  const today = todayYmd();
  // Precompute today's [start, end) range once per unit rather than per row.
  const currentRange: Record<CadenceUnit, [string, string]> = {
    weekly: [periodStartFor("weekly", today), periodEndExclusiveFor("weekly", today)],
    monthly: [periodStartFor("monthly", today), periodEndExclusiveFor("monthly", today)],
    quarterly: [periodStartFor("quarterly", today), periodEndExclusiveFor("quarterly", today)],
  };

  const order: string[] = [];
  const map = new Map<string, DeliverableOverview>();

  for (const r of rows) {
    let o = map.get(r.deliverable_id);
    if (!o) {
      o = {
        deliverable_id: r.deliverable_id,
        category: r.category,
        name: r.name,
        cadence: r.cadence,
        kind: normKind(r.kind),
        cadence_unit: normCadenceUnit(r.cadence_unit),
        status: "not_started",
        worked_ever: false,
        last_work_done: "",
        last_activity_week: "",
        completed_on: "",
        met: false,
      };
      map.set(r.deliverable_id, o);
      order.push(r.deliverable_id);
    }
    if (!r.week_start) continue; // deliverable with no entries yet

    const status = normStatus(r.status);
    const workDone = (r.work_done ?? "").trim();
    if (workDone || status !== "not_started") o.worked_ever = true;

    // rows arrive week_start ascending, so the last write wins for "latest".
    o.last_activity_week = r.week_start;
    if (workDone) o.last_work_done = workDone;
    if (DONE_STATUSES.includes(status)) o.completed_on = r.week_start;

    // Recurring: any entry falling inside the CURRENT period counts as this
    // period's status (last one within range wins, thanks to ascending
    // order) — no entry in range at all leaves the default "not_started".
    // One-time: handled separately below via completed_on (sticky forever).
    const sentAt = r.sent_for_approval_at;
    const entryMet = countsAsDeliverableMet({ status, sentForApprovalAt: sentAt });
    if (o.kind === "one_time") {
      if (status === "canceled") o.met = false;
      else if (entryMet) o.met = true;
    }
    if (o.kind === "recurring") {
      const [start, end] = currentRange[o.cadence_unit];
      if (r.week_start >= start && r.week_start < end) {
        o.status = status;
        if (status === "canceled") o.met = false;
        else if (entryMet) o.met = true;
      }
    }
  }

  const list = order.map((id) => map.get(id)!);
  for (const o of list) {
    // One-time items that were delivered (sent for approval, scheduled,
    // completed, shared, approved, or canceled) render as "Completed"
    // regardless of period, and get pushed below the ongoing work.
    if (o.kind === "one_time" && o.completed_on) o.status = "completed";
  }
  return list.sort((a, b) => rank(a) - rank(b));
}

// Ongoing work first; finished one-time setup last.
function rank(o: DeliverableOverview): number {
  return o.kind === "one_time" && o.completed_on ? 1 : 0;
}

export interface WeekBounds {
  /** Monday of the earliest week there is anything to show, or "" if none. */
  earliest: string;
  /** Monday of the latest week worth showing: this week, never a future one. */
  latest: string;
}

/**
 * The range the client-facing week picker is allowed to move through.
 *
 * The picker used to be two unbounded arrows, so a client could page forward into
 * 2031 a week at a time and read "No updates logged for this week yet" the whole
 * way — which looks like an account going quiet rather than the end of the record.
 *
 * The floor is the first week anything was logged. The ceiling is the current
 * week, even when an entry sits beyond it: a monthly deliverable's entry is filed
 * under the start of its period, and work planned ahead is not a week the client
 * should be reading yet.
 */
export function weekBounds(clientId: string): WeekBounds {
  const row = getDb()
    .prepare(
      `SELECT MIN(week_start) AS earliest FROM snapshot_entries WHERE client_id = ?`
    )
    .get(clientId) as { earliest: string | null };
  const thisWeek = mondayOf(new Date());
  const earliest = row.earliest || "";
  return {
    earliest,
    // An account whose only entries are period-keyed ahead of today still gets a
    // sane range rather than one that ends before it begins.
    latest: earliest && earliest > thisWeek ? earliest : thisWeek,
  };
}

/* -------------------------------------------------------- contract status */

export interface ContractStatus {
  pct: number; // 0-100
  doneCount: number;
  totalCount: number;
  /** Recurring items whose current period is still open. Not counted as misses. */
  inFlightCount: number;
  onTrack: boolean;
  label: string;
}

/**
 * How much of the recurring contract is being delivered.
 *
 * Scored against the last CLOSED period, not the one in progress. Scoring the
 * open period made the number tell an untruth on a schedule: every monthly
 * deliverable resets to "not started" on the 1st, so on the 2nd of the month a
 * fully-delivered account read 0% and "Significantly behind" — and it disagreed
 * with the overdue banner sitting next to it, which correctly waits for a period
 * to end before calling anything late.
 *
 * So a deliverable counts one of three ways:
 *
 *   - **A miss**, if the period that just ended closed without it being done.
 *     This is exactly what the behind report flags, and reusing that set is what
 *     keeps the percentage and the "N overdue" banner from contradicting.
 *   - **A hit**, if it has a closed period it did not miss, or it is already
 *     delivered in the current one (sent for approval, scheduled, completed,
 *     shared, or approved, including a revision after the approval send).
 *   - **In flight**, if it is too new to have a closed period. There is no fact
 *     yet about whether it will be delivered, so it is counted separately rather
 *     than scored as a failure. An account where everything is in flight has
 *     nothing to score, which is more honest than 0%.
 *
 * One-time setup items never count. They are not a recurring promise.
 */
export function contractStatus(clientId: string): ContractStatus {
  const overview = deliverableOverview(clientId).filter((d) => d.kind === "recurring");
  if (!overview.length) {
    return {
      pct: 0,
      doneCount: 0,
      totalCount: 0,
      inFlightCount: 0,
      onTrack: true,
      label: "No recurring deliverables",
    };
  }

  const behind = new Set(
    behindDeliverablesForClient(clientId)
      .filter((b) => b.kind === "recurring")
      .map((b) => b.deliverable_id)
  );

  // A deliverable can only be judged once the client has lived through a whole
  // period since launch (or since the row was added, when launch is not set).
  const today = todayYmd();
  const account = getAccount(clientId);
  const launch = account ? snapshotLaunchDateFor(account) : null;
  const createdAt = new Map(
    (
      getDb()
        .prepare(
          `SELECT id, cadence_unit, created_at FROM snapshot_deliverables
           WHERE client_id = ? AND active = 1`
        )
        .all(clientId) as Array<{ id: string; cadence_unit: string; created_at: string }>
    ).map((d) => [d.id, d])
  );
  const hasClosedPeriod = (id: string, unit: CadenceUnit): boolean => {
    const row = createdAt.get(id);
    if (!row) return false;
    const start = launch || row.created_at.slice(0, 10);
    return start < periodStartFor(unit, today);
  };

  let doneCount = 0;
  let totalCount = 0;
  let inFlightCount = 0;

  for (const d of overview) {
    if (behind.has(d.deliverable_id)) {
      totalCount++;
      continue;
    }
    if (hasClosedPeriod(d.deliverable_id, d.cadence_unit) || d.met) {
      doneCount++;
      totalCount++;
      continue;
    }
    inFlightCount++;
  }

  if (!totalCount) {
    return {
      pct: 100,
      doneCount: 0,
      totalCount: 0,
      inFlightCount,
      onTrack: true,
      label: "Nothing due yet",
    };
  }

  const pct = Math.round((doneCount / totalCount) * 100);
  const onTrack = pct >= 90;
  const label = pct >= 90 ? "On track" : pct >= 60 ? "Behind" : "Significantly behind";
  return { pct, doneCount, totalCount, inFlightCount, onTrack, label };
}

/* ------------------------------------------------------------- behind */

export interface BehindItem {
  deliverable_id: string;
  client_id: string;
  category: string;
  name: string;
  kind: DeliverableKind;
  cadence_unit: CadenceUnit | null; // null for one-time
  due_date: string; // YYYY-MM-DD — the deadline that was missed
  status: SnapshotStatus;
}

function subDaysYmd(ymd: string, n: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(y, m - 1, d - n);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

// Deliverables that are actually overdue, not just "not done yet with time
// left": a recurring item is only flagged once the period it was due in has
// fully ended (a monthly item isn't behind on day 2 of the month — it's
// behind once that month is over and it was never delivered). A one-time
// item is only flagged if it has a manually-set due date that has passed.
export function behindDeliverablesForClient(clientId: string): BehindItem[] {
  const today = todayYmd();
  const deliverables = getDb()
    .prepare(`SELECT * FROM snapshot_deliverables WHERE client_id = ? AND active = 1`)
    .all(clientId) as SnapshotDeliverable[];
  if (!deliverables.length) return [];

  // Every entry for the account in one read, then grouped in memory. This used to
  // be a query per deliverable, which the cross-account behind report multiplied
  // by the client count — roughly a thousand round trips to render one page.
  const entries = getDb()
    .prepare(
      `SELECT deliverable_id, week_start, status, sent_for_approval_at, updated_at
         FROM snapshot_entries
       WHERE client_id = ?
       ORDER BY updated_at ASC, week_start ASC`
    )
    .all(clientId) as Array<{
    deliverable_id: string;
    week_start: string;
    status: string;
    sent_for_approval_at: string | null;
    updated_at: string;
  }>;

  const byDeliverable = new Map<
    string,
    Array<{ week_start: string; status: SnapshotStatus; sent_for_approval_at: string | null }>
  >();
  for (const e of entries) {
    const list = byDeliverable.get(e.deliverable_id) || [];
    list.push({
      week_start: e.week_start,
      status: normStatus(e.status),
      sent_for_approval_at: e.sent_for_approval_at,
    });
    byDeliverable.set(e.deliverable_id, list);
  }

  const account = getAccount(clientId);
  const launch = account ? snapshotLaunchDateFor(account) : null;
  const out: BehindItem[] = [];
  for (const d of deliverables) {
    const own = byDeliverable.get(d.id) || [];

    if (normKind(d.kind) === "one_time") {
      if (!d.due_date || d.due_date >= today) continue; // no deadline set, or not due yet
      if (
        own.some(
          (e) =>
            e.status === "canceled" ||
            countsAsDeliverableMet({
              status: e.status,
              sentForApprovalAt: e.sent_for_approval_at,
            })
        )
      ) {
        continue;
      }
      out.push({
        deliverable_id: d.id,
        client_id: clientId,
        category: d.category,
        name: d.name,
        kind: "one_time",
        cadence_unit: null,
        due_date: d.due_date,
        status: "not_started",
      });
      continue;
    }

    const unit = normCadenceUnit(d.cadence_unit);
    const currentStart = periodStartFor(unit, today);
    // Scoring starts at launch, not when we imported the row. An account that
    // went live last year is judged on last period even if the deliverable was
    // typed in today; an account that launched this period is not late yet.
    const clockStart = launch || d.created_at.slice(0, 10);
    if (clockStart >= currentStart) continue;
    const dueDate = subDaysYmd(currentStart, 1); // last day of the period that just ended
    const priorPeriodStart = periodStartFor(unit, dueDate);
    // Entries arrive in write order, so the last one inside the closed period is
    // the team's final word on it.
    const inPeriod = own.filter(
      (e) => e.week_start >= priorPeriodStart && e.week_start < currentStart
    );
    const last = inPeriod.length ? inPeriod[inPeriod.length - 1] : null;
    const status = last ? last.status : "not_started";
    if (status === "canceled") continue;
    if (
      inPeriod.some((e) =>
        countsAsDeliverableMet({
          status: e.status,
          sentForApprovalAt: e.sent_for_approval_at,
        })
      )
    ) {
      continue;
    }
    out.push({
      deliverable_id: d.id,
      client_id: clientId,
      category: d.category,
      name: d.name,
      kind: "recurring",
      cadence_unit: unit,
      due_date: dueDate,
      status,
    });
  }
  return out;
}

export interface ClientBehindReport {
  client_id: string;
  client_name: string;
  items: BehindItem[];
}

// Every active client with at least one overdue deliverable, for the
// cross-account behind report.
export function behindReportAllClients(): ClientBehindReport[] {
  const clients = getDb()
    .prepare(
      `SELECT id, name FROM rev_clients WHERE active = 1 AND archived_at IS NULL ORDER BY name COLLATE NOCASE`
    )
    .all() as Array<{ id: string; name: string }>;
  const enrolled = enrolledClientIds();
  const out: ClientBehindReport[] = [];
  for (const c of clients) {
    if (!enrolled.has(c.id)) continue;
    const items = behindDeliverablesForClient(c.id);
    if (items.length) out.push({ client_id: c.id, client_name: c.name, items });
  }
  return out;
}

/* ------------------------------------------------------ progress reset */

export interface SnapshotProgressResetResult {
  dryRun: boolean;
  clients: Array<{ id: string; name: string }>;
  deleted: SnapshotProgressResetCounts;
}

/**
 * Wipe weekly snapshot fill progress while keeping contracted deliverables.
 *
 * Preserves snapshot_deliverables (and the account rows / share tokens on
 * rev_clients). Clears every logged entry, win, lead, metric point, client
 * revenue report, and weekly outreach record for the selected accounts.
 *
 * By default only allowlisted accounts are touched. Pass allowlistedOnly: false
 * to reset every active account that has at least one deliverable configured.
 */
export function resetSnapshotProgress(opts?: {
  allowlistedOnly?: boolean;
  clientIds?: string[];
  dryRun?: boolean;
}): SnapshotProgressResetResult {
  const db = getDb();
  const allowlistedOnly = opts?.allowlistedOnly !== false;
  const dryRun = Boolean(opts?.dryRun);

  let clients: Array<{ id: string; name: string }>;
  if (opts?.clientIds?.length) {
    const placeholders = opts.clientIds.map(() => "?").join(", ");
    clients = db
      .prepare(
        `SELECT id, name FROM rev_clients
          WHERE active = 1 AND archived_at IS NULL AND id IN (${placeholders})
         ORDER BY name COLLATE NOCASE`
      )
      .all(...opts.clientIds) as Array<{ id: string; name: string }>;
  } else if (allowlistedOnly) {
    clients = listAccounts().map((a) => ({ id: a.id, name: a.name }));
  } else {
    clients = db
      .prepare(
        `SELECT c.id, c.name FROM rev_clients c
         WHERE c.active = 1
           AND c.archived_at IS NULL
           AND EXISTS (
             SELECT 1 FROM snapshot_deliverables d
             WHERE d.client_id = c.id AND d.active = 1
           )
         ORDER BY c.name COLLATE NOCASE`
      )
      .all() as Array<{ id: string; name: string }>;
  }

  if (allowlistedOnly) {
    clients = clients.filter((c) => isSnapshotEnrolled(c.id));
  }

  const deleted = deleteSnapshotProgress(
    db,
    clients.map((c) => c.id),
    dryRun
  );
  return { dryRun, clients, deleted };
}
