import {clearFailure,recordFailure} from "./failures";
import { ASSIGNED_CAMPAIGN_ACCOUNT, assignedCampaignIds, assignedClientIds } from "./campaign-account-scope";
// Home "My work": a local cache of Basecamp to-dos, classified against the
// contracted email and automation work already on the desk, with read-only
// time-tracking flags and a command queue a lead can approve.
//
// Writes to Basecamp happen only when someone completes a to-do, changes a
// due date, posts a comment, or approves a queued action. Nothing here sends
// email or creates Forecast tasks.

import { nanoid } from "nanoid";
import {
  hasTemplatePlaceholder,
  isTemplateLibraryProject,
  type BcAssignment,
} from "./assignments";
import {
  asPerson,
  basecampConnected,
  basecampTodoAppUrl,
  commentOnCard,
  completeTodo,
  createAssignedTodo,
  listMyAssignments,
  listProjectCompletedTodos,
  listProjectTodos,
  updateAssignmentDue,
  type BcTodo,
} from "./basecamp";
import { getConnection, hasConnection, SERVICE, type BcIdentity } from "./basecamp-identity";
import { WEEKLY_CAPACITY_HOURS } from "./forecast-capacity";
import { rowOmitsArchivedClient } from "./active-clients";
import {
  automationPace,
  campaignCountsTowardQuota,
  campaignReachedClient,
  contractPace,
  daysInPeriod,
  type PaceStatus,
} from "./email-launch";
import { campaignCountsAsDeliveredSql } from "./deliverable-met";
import { getDb, nowIso } from "./db";
import {
  BASECAMP_NAME_ALIASES,
  OWNER_SLUG,
  PEOPLE,
  basecampNamesFor,
  personLabel,
  personTeam,
} from "./people";
import { APP_TIME_ZONE, currentPeriod } from "./period";
import { classifyHubWorkType, type HubWorkType } from "./snapshot-basecamp-suggestions";
import { addWeeks, currentWeek } from "./week";

export type { HubWorkType };

export type HubTodoStatus = "overdue" | "due_soon" | "open" | "completed";
export type HubTodoKind = "todo" | "card" | "step";

export type HubTodo = {
  id: string;
  projectId: string;
  projectName: string;
  clientId: string | null;
  clientName: string;
  title: string;
  listName: string;
  appUrl: string;
  dueOn: string | null;
  completed: boolean;
  workType: HubWorkType;
  contracted: boolean;
  status: HubTodoStatus;
  loggedHours: number;
  needsTime: boolean;
  assigneeSlugs: string[];
  /** When this cached row was last written. Used to sort recently touched to-dos. */
  updatedAt: string;
  kind: HubTodoKind;
};

export type HubViewer = { person: string | null; isAdmin: boolean };

type TodoRow = {
  id: string;
  project_id: string;
  client_id: string | null;
  client_name: string;
  project_name: string;
  title: string;
  list_name: string;
  app_url: string;
  due_on: string | null;
  starts_on: string | null;
  completed: number;
  completed_at: string;
  assignee_ids: string;
  assignee_slugs: string;
  kind: string;
  source: string;
  synced_at: string;
};

type ClientRow = {
  id: string;
  name: string;
  monthly_email_quota: number;
  basecamp_project_id: string;
};

type CampaignRow = {
  id: string;
  title: string;
  client_id: string | null;
  status: string;
  presentation: string;
  internal_review_todo_id: string | null;
  board_period: string | null;
  created_at: string;
};

type DeliverableRow = {
  id: string;
  client_id: string;
  name: string;
  category: string;
  team: string;
};

type AutomationRow = {
  id: string;
  client_id: string;
  name: string;
  status: string;
};

export type ContractedEmail = {
  quota: number;
  /** Emails this month that count on the Lifecycle board (sent for approval, scheduled, or sent). */
  delivered: number;
  campaigns: number;
  campaignsWithTodo: number;
  todos: number;
  todosCheckedOff: number;
  met: boolean;
  missingSlots: number;
  nakedCampaigns: Array<{ id: string; title: string }>;
};

export type ContractedAutomation = {
  id: string;
  name: string;
  /** lifecycle_automations status: live, draft, or paused. Live is the GHL source of truth. */
  status: string;
  live: boolean;
  todoId: string | null;
  todoTitle: string | null;
  checkedOff: boolean;
  met: boolean;
};

export type ContractedBasecampTodo = {
  id: string;
  title: string;
  appUrl: string;
  completed: boolean;
};

export type ContractedClient = {
  clientId: string;
  clientName: string;
  projectId: string;
  email: ContractedEmail | null;
  automations: ContractedAutomation[];
  deliverables: ContractedAutomation[];
  /** The contracted email to-do in Basecamp, such as "Email Campaigns 2x/mo". */
  basecampTodo: ContractedBasecampTodo | null;
  boardSaysMet: boolean;
  met: boolean;
  pace: PaceStatus;
  paceLabel: string;
};

export type ContractedReport = {
  period: string;
  clients: ContractedClient[];
};

export type RadarLine = {
  id: string;
  kind: "overdue" | "due_soon" | "approval" | "thread";
  title: string;
  meta: string;
  href: string;
  todoId: string | null;
  clientId: string | null;
};

export type HubRadar = {
  overdue: number;
  dueSoon: number;
  staleApprovals: number;
  awaitingReply: number;
  lines: RadarLine[];
};

export type CapacityRow = {
  slug: string;
  label: string;
  planned: number;
  remaining: number;
  emailTeam: boolean;
};

export type CommandSuggestion = {
  id: string;
  kind: "create_todo" | "nudge";
  title: string;
  detail: string;
  summary: string;
  clientId: string | null;
  clientName: string;
  projectId: string | null;
  todoId: string | null;
  assignee: string | null;
  assigneeLabel: string;
  dueOn: string | null;
  note: string;
  listName: string;
  atCapacity: boolean;
  capacityNote: string;
};

export type CommandQueueItem = {
  id: string;
  suggestionId: string;
  kind: "create_todo" | "nudge";
  status: string;
  summary: string;
  clientId: string | null;
  clientName: string;
  projectId: string | null;
  todoId: string | null;
  assignee: string | null;
  dueOn: string | null;
  note: string;
  title: string;
  listName: string;
  createdAt: string;
};

export type CommandCenter = {
  generatedAt: string;
  period: string;
  weekStart: string;
  capacity: CapacityRow[];
  suggestions: CommandSuggestion[];
  queue: CommandQueueItem[];
};

/** More than two days sitting with the client. */
const STALE_APPROVAL_DAYS = 2;
/** An in_review campaign older than this is leftover noise, not today's work. */
const STALE_APPROVAL_MAX_DAYS = 60;
const REPLY_WINDOW_DAYS = 14;
const PRIORITY_CAP = 8;
/** Refresh Basecamp on the next Home load once the cache is this old. */
export const HUB_TODO_STALE_MS = 15 * 60 * 1000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL_CADENCE_RE =
  /\b(?:email\s+campaigns?|monthly\s+emails?|newsletters?|e-?mail\s+campaigns?)\b/i;
const CADENCE_COUNT_RE = /\b\d+\s*x\s*\/\s*(?:mo|month)\b/i;
const NOISE_TITLE_RE = /^(?:test|sample|demo|scratch)\b|\btest campaign\b/i;

/** Basecamp writes the owner as "Michael Piarulli" or "Piarulli Michael", not the slug. */
const OWNER_ASSIGNEE_NAMES = ["Michael", "Michael Piarulli", "Piarulli Michael"];

export function hubToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: APP_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function dueHorizon(now = new Date()): string {
  return hubToday(new Date(now.getTime() + 48 * 60 * 60 * 1000));
}

function periodEnd(period: string): string {
  const [year, month] = period.split("-").map(Number);
  const last = new Date(Date.UTC(year, month, 0));
  return last.toISOString().slice(0, 10);
}

export function todoStatus(dueOn: string | null, completed: boolean, now = new Date()): HubTodoStatus {
  if (completed) return "completed";
  const today = hubToday(now);
  const horizon = dueHorizon(now);
  if (dueOn && dueOn < today) return "overdue";
  if (dueOn && dueOn >= today && dueOn <= horizon) return "due_soon";
  return "open";
}

export function viewerFromSession(session: {
  role: "admin" | "forecast";
  person: string | null;
} | null): HubViewer {
  if (!session) return { person: null, isAdmin: false };
  const isAdmin = session.role === "admin" && session.person !== ASSIGNED_CAMPAIGN_ACCOUNT;
  const person = isAdmin && !session.person ? OWNER_SLUG : session.person;
  return { person, isAdmin };
}

export function isLeadViewer(viewer: HubViewer): boolean {
  if (viewer.person === ASSIGNED_CAMPAIGN_ACCOUNT) return false;
  return viewer.isAdmin || personTeam(viewer.person) === "email";
}

function splitList(value: string | null | undefined): string[] {
  return (value || "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

function joinList(values: string[]): string {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))].join(",");
}

function asKind(kind: string): HubTodoKind {
  if (kind === "card" || kind === "step") return kind;
  return "todo";
}

function norm(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function looseMatch(a: string, b: string): boolean {
  const left = norm(a);
  const right = norm(b);
  if (left.length < 4 || right.length < 4) return false;
  return left.includes(right) || right.includes(left);
}

/** Roster slug for a session or a stored assignee. "owner" is the null-person admin session. */
export function canonicalAssigneeSlug(value: string): string {
  const slug = value.trim().toLowerCase();
  if (!slug) return "";
  if (slug === "owner" || slug === "michael piarulli" || slug === "piarulli michael") return OWNER_SLUG;
  return slug;
}

function nameKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((part) => part.length > 1)
    .sort()
    .join(" ");
}

export type AssigneeProfile = {
  slug: string;
  personId: number | null;
  names: string[];
  emails: string[];
};

/**
 * Which roster slugs a Basecamp assignee is. Ids win. Names match the full
 * Basecamp display name in either order ("Michael Piarulli" / "Piarulli Michael")
 * and an exact short name. "Michael Smith" does not match "Michael".
 */
export function slugsForAssignees(
  input: { assigneeIds?: number[]; assigneeNames?: string[] },
  profiles: AssigneeProfile[]
): string[] {
  const slugs = new Set<string>();
  const ids = new Set((input.assigneeIds || []).filter((id) => Number.isFinite(id) && id > 0));
  const names = (input.assigneeNames || []).map((name) => name.trim()).filter(Boolean);
  for (const profile of profiles) {
    if (profile.personId && ids.has(profile.personId)) {
      slugs.add(canonicalAssigneeSlug(profile.slug));
      continue;
    }
    const keys = new Set(profile.names.map(nameKey).filter(Boolean));
    const emails = new Set(profile.emails.map((email) => email.trim().toLowerCase()).filter(Boolean));
    for (const name of names) {
      const raw = name.trim().toLowerCase();
      if (emails.has(raw) || keys.has(nameKey(name))) slugs.add(canonicalAssigneeSlug(profile.slug));
    }
  }
  return [...slugs].filter(Boolean);
}

function assigneeProfiles(): AssigneeProfile[] {
  const rows = getDb()
    .prepare(`SELECT person, bc_person_id, bc_name, bc_email FROM basecamp_connections`)
    .all() as Array<{ person: string; bc_person_id: number; bc_name: string; bc_email: string }>;
  const profiles: AssigneeProfile[] = rows.map((row) => ({
    slug: canonicalAssigneeSlug(row.person) || row.person,
    personId: row.bc_person_id || null,
    names: [row.bc_name, personLabel(row.person)].map((name) => name.trim()).filter(Boolean),
    emails: [row.bc_email].map((email) => email.trim()).filter(Boolean),
  }));
  let owner = profiles.find((profile) => profile.slug === OWNER_SLUG);
  if (!owner) {
    owner = { slug: OWNER_SLUG, personId: null, names: [], emails: [] };
    profiles.push(owner);
  }
  owner.names = [...new Set([...owner.names, ...OWNER_ASSIGNEE_NAMES, personLabel(OWNER_SLUG)])];
  // A stored connection is the id we match. getConnection also sees a row whose
  // token can no longer be decrypted, which hasConnection would reject.
  const stored = getConnection(OWNER_SLUG);
  if (stored?.bc_person_id && !owner.personId) owner.personId = stored.bc_person_id;
  // Roster aliases apply before someone connects Basecamp. Nathan Box and
  // Nate Box both land on his slug, so the Home assignee filter can find him.
  for (const slug of Object.keys(BASECAMP_NAME_ALIASES)) {
    let profile = profiles.find((row) => canonicalAssigneeSlug(row.slug) === slug);
    if (!profile) {
      profile = { slug, personId: null, names: [], emails: [] };
      profiles.push(profile);
    }
    profile.names = [...new Set([...profile.names, ...basecampNamesFor(slug)])];
  }
  return profiles;
}

function assignedToViewer(todo: HubTodo, viewer: HubViewer): boolean {
  if (!viewer.person) return false;
  const want = canonicalAssigneeSlug(viewer.person);
  return todo.assigneeSlugs.some((slug) => canonicalAssigneeSlug(slug) === want);
}

function formatHours(hours: number): string {
  const rounded = Math.round(hours * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function commentHtml(body: string): string {
  return `<div>${escapeHtml(body).replace(/\n/g, "<br>")}</div>`;
}

function todoIdsFromStored(raw: string | null | undefined, legacyId: string | null | undefined): string[] {
  const ids: string[] = [];
  const legacy = (legacyId || "").trim();
  if (legacy) ids.push(legacy);
  if (raw && raw.trim()) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (typeof item === "string" && item.trim()) ids.push(item.trim());
          else if (item && typeof item === "object" && "id" in item) {
            const id = String((item as { id?: unknown }).id || "").trim();
            if (id) ids.push(id);
          }
        }
      }
    } catch {
      // A bad JSON blob is ignored. The legacy id above still counts.
    }
  }
  return [...new Set(ids)];
}

function deliverableWorkType(row: { name: string; category: string; team: string }): HubWorkType {
  const fromText = classifyHubWorkType({
    title: row.name,
    place: `${row.category} ${row.team}`,
  });
  if (fromText !== "other") return fromText;
  if (row.team === "email") return "email";
  return "other";
}

function campaignWorkType(row: { presentation: string; title: string }): HubWorkType {
  if ((row.presentation || "") === "automation") return "automation";
  const fromTitle = classifyHubWorkType({ title: row.title });
  return fromTitle === "other" ? "email" : fromTitle;
}

type TimeInfo = { hours: number; hasTask: boolean };

function timeByTodo(): Map<string, TimeInfo> {
  const db = getDb();
  const tasks = db
    .prepare(
      `SELECT basecamp_todo_id AS id,
              SUM(actual_hours) AS actual_hours,
              SUM(tracked_seconds) AS tracked_seconds
         FROM forecast_tasks
        WHERE TRIM(basecamp_todo_id) != ''
        GROUP BY basecamp_todo_id`
    )
    .all() as Array<{ id: string; actual_hours: number; tracked_seconds: number }>;
  const logs = db
    .prepare(
      `SELECT ft.basecamp_todo_id AS id, SUM(l.hours) AS hours
         FROM forecast_time_logs l
         JOIN forecast_tasks ft ON ft.id = l.task_id
        WHERE TRIM(ft.basecamp_todo_id) != ''
        GROUP BY ft.basecamp_todo_id`
    )
    .all() as Array<{ id: string; hours: number }>;
  const logged = new Map(logs.map((row) => [row.id, row.hours || 0]));
  const out = new Map<string, TimeInfo>();
  for (const task of tasks) {
    const fromLogs = logged.get(task.id) || 0;
    const hours = (fromLogs > 0 ? fromLogs : task.actual_hours || 0) + (task.tracked_seconds || 0) / 3600;
    out.set(task.id, { hours: Math.round(hours * 100) / 100, hasTask: true });
  }
  return out;
}

type ExplicitLink = { workType: HubWorkType; contracted: boolean };

function explicitLinks(period: string): Map<string, ExplicitLink> {
  const db = getDb();
  const links = new Map<string, ExplicitLink>();
  const deliverables = db
    .prepare(
      `SELECT id, client_id, name, category, team
         FROM snapshot_deliverables
        WHERE active = 1`
    )
    .all() as DeliverableRow[];
  const byDeliverable = new Map(deliverables.map((row) => [row.id, row]));
  const entries = db
    .prepare(
      `SELECT deliverable_id, basecamp_todo_id, basecamp_todos
         FROM snapshot_entries`
    )
    .all() as Array<{
    deliverable_id: string;
    basecamp_todo_id: string;
    basecamp_todos: string;
  }>;
  for (const entry of entries) {
    const deliverable = byDeliverable.get(entry.deliverable_id);
    if (!deliverable) continue;
    const workType = deliverableWorkType(deliverable);
    if (workType === "other") continue;
    for (const id of todoIdsFromStored(entry.basecamp_todos, entry.basecamp_todo_id)) {
      links.set(id, { workType, contracted: true });
    }
  }
  const campaigns = db
    .prepare(
      `SELECT id, title, client_id, status, presentation, internal_review_todo_id,
              board_period, created_at
         FROM campaigns
        WHERE archived_at IS NULL
          AND TRIM(IFNULL(internal_review_todo_id, '')) != ''`
    )
    .all() as CampaignRow[];
  for (const campaign of campaigns) {
    if (!onPeriod(campaign, period)) continue;
    const id = (campaign.internal_review_todo_id || "").trim();
    if (!id || links.has(id)) continue;
    links.set(id, { workType: campaignWorkType(campaign), contracted: true });
  }
  return links;
}

function onPeriod(campaign: CampaignRow, period: string): boolean {
  if (campaign.board_period) return campaign.board_period === period;
  return (campaign.created_at || "").slice(0, 7) === period;
}

/** Email volume for the month. Automation packages are not email quota. */
function emailCampaignInPeriod(campaign: CampaignRow, period: string): boolean {
  if (!campaignCountsTowardQuota(campaign.presentation, campaign.title)) return false;
  return onPeriod(campaign, period);
}

function loadClients(): ClientRow[] {
  return getDb()
    .prepare(
      `SELECT id, name, monthly_email_quota, basecamp_project_id
         FROM rev_clients
        WHERE active = 1 AND archived_at IS NULL
        ORDER BY name COLLATE NOCASE ASC`
    )
    .all() as ClientRow[];
}

function loadRows(): TodoRow[] {
  return getDb()
    .prepare(`SELECT * FROM basecamp_todos ORDER BY due_on IS NULL, due_on ASC, title ASC`)
    .all() as TodoRow[];
}

export function allHubTodos(now = new Date()): HubTodo[] {
  const period = currentPeriod(now);
  const links = explicitLinks(period);
  const time = timeByTodo();
  const names = contractedNames(period);
  return loadRows().map((row) => decorate(row, links, time, names, now));
}

type NameHit = { clientId: string; name: string; workType: HubWorkType };

function contractedNames(period: string): NameHit[] {
  const db = getDb();
  const hits: NameHit[] = [];
  const deliverables = db
    .prepare(
      `SELECT id, client_id, name, category, team
         FROM snapshot_deliverables WHERE active = 1`
    )
    .all() as DeliverableRow[];
  for (const row of deliverables) {
    const workType = deliverableWorkType(row);
    if (workType === "other") continue;
    hits.push({ clientId: row.client_id, name: row.name, workType });
  }
  const automations = db
    .prepare(
      `SELECT id, client_id, name, status
         FROM lifecycle_automations
        WHERE client_id IS NOT NULL AND status != 'paused'`
    )
    .all() as AutomationRow[];
  for (const row of automations) {
    hits.push({ clientId: row.client_id, name: row.name, workType: "automation" });
  }
  const campaigns = periodCampaigns(period);
  for (const campaign of campaigns) {
    if (!campaign.client_id) continue;
    hits.push({
      clientId: campaign.client_id,
      name: campaign.title,
      workType: campaignWorkType(campaign),
    });
  }
  return hits;
}

function periodCampaigns(period: string): CampaignRow[] {
  const rows = getDb()
    .prepare(
      `SELECT id, title, client_id, status, presentation, internal_review_todo_id,
              board_period, created_at
         FROM campaigns
        WHERE archived_at IS NULL`
    )
    .all() as CampaignRow[];
  return rows.filter((row) => emailCampaignInPeriod(row, period));
}

function decorate(
  row: TodoRow,
  links: Map<string, ExplicitLink>,
  time: Map<string, TimeInfo>,
  names: NameHit[],
  now: Date
): HubTodo {
  const link = links.get(row.id);
  let workType = link?.workType || classifyHubWorkType({ title: row.title, place: row.list_name });
  let contracted = Boolean(link?.contracted);
  if (!link && row.client_id) {
    const hit = names.find(
      (name) => name.clientId === row.client_id && looseMatch(row.title, name.name)
    );
    if (hit) {
      contracted = true;
      if (workType === "other") workType = hit.workType;
    }
  }
  const completed = row.completed === 1;
  const status = todoStatus(row.due_on, completed, now);
  const tracked = time.get(row.id);
  const loggedHours = tracked?.hours || 0;
  const needsTime =
    loggedHours <= 0 &&
    (status === "completed" ||
      status === "overdue" ||
      status === "due_soon" ||
      Boolean(tracked?.hasTask));
  return {
    id: row.id,
    projectId: row.project_id,
    projectName: row.project_name,
    clientId: row.client_id,
    clientName: row.client_name,
    title: row.title,
    listName: row.list_name,
    appUrl: row.app_url,
    dueOn: row.due_on,
    completed,
    workType,
    contracted,
    status,
    loggedHours,
    needsTime,
    assigneeSlugs: splitList(row.assignee_slugs),
    updatedAt: row.synced_at || row.completed_at || "",
    kind: asKind(row.kind),
  };
}

function visibleTo(todo: HubTodo, viewer: HubViewer): boolean {
  return assignedToViewer(todo, viewer);
}

export function listHubTodos(viewer: HubViewer, now = new Date()): HubTodo[] {
  return allHubTodos(now)
    .filter((todo) => visibleTo(todo, viewer))
    .sort(compareTodos);
}

function compareTodos(a: HubTodo, b: HubTodo): number {
  const rank: Record<HubTodoStatus, number> = {
    overdue: 0,
    due_soon: 1,
    open: 2,
    completed: 3,
  };
  if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
  const due = (a.dueOn || "9999").localeCompare(b.dueOn || "9999");
  if (due !== 0) return due;
  return a.title.localeCompare(b.title);
}

export function latestTodoSyncAt(): string | null {
  const row = getDb()
    .prepare(`SELECT MAX(synced_at) AS synced_at FROM basecamp_todos`)
    .get() as { synced_at: string | null };
  return row?.synced_at || null;
}

function todoInPeriod(todo: HubTodo, period: string): boolean {
  if (!todo.completed) return true;
  const stamp = (todo.dueOn || "").slice(0, 7);
  return stamp === period;
}

function findTodoForName(todos: HubTodo[], clientId: string, name: string): HubTodo | null {
  const matches = todos.filter(
    (todo) => todo.clientId === clientId && looseMatch(todo.title, name)
  );
  if (!matches.length) return null;
  const exact = matches.find((todo) => norm(todo.title) === norm(name));
  const open = matches.find((todo) => !todo.completed);
  return exact || open || matches[0];
}

export function buildContractedCheckIn(now = new Date()): ContractedReport {
  const period = currentPeriod(now);
  const todos = allHubTodos(now);
  const clients = loadClients();
  const campaigns = periodCampaigns(period);
  const db = getDb();
  const deliverables = db
    .prepare(
      `SELECT id, client_id, name, category, team
         FROM snapshot_deliverables WHERE active = 1`
    )
    .all() as DeliverableRow[];
  const automations = db
    .prepare(
      `SELECT id, client_id, name, status
         FROM lifecycle_automations
        WHERE client_id IS NOT NULL AND status != 'paused'`
    )
    .all() as AutomationRow[];
  const entries = db
    .prepare(
      `SELECT deliverable_id, basecamp_todo_id, basecamp_todos FROM snapshot_entries`
    )
    .all() as Array<{
    deliverable_id: string;
    basecamp_todo_id: string;
    basecamp_todos: string;
  }>;
  const linksByDeliverable = new Map<string, string[]>();
  for (const entry of entries) {
    const ids = todoIdsFromStored(entry.basecamp_todos, entry.basecamp_todo_id);
    if (!ids.length) continue;
    const prev = linksByDeliverable.get(entry.deliverable_id) || [];
    linksByDeliverable.set(entry.deliverable_id, [...new Set([...prev, ...ids])]);
  }
  const board = db
    .prepare(
      `SELECT client_id, column_key
         FROM lifecycle_board_cards
        WHERE period = ? AND dismissed = 0`
    )
    .all(period) as Array<{ client_id: string; column_key: string }>;
  const boardMet = new Set(
    board
      .filter((row) => row.column_key === "deliverables_met" || row.column_key === "completed")
      .map((row) => row.client_id)
  );
  const byId = new Map(todos.map((todo) => [todo.id, todo]));
  const deliveredByClient = deskDeliveredByClient(period);
  const out: ContractedClient[] = [];

  for (const client of clients) {
    const clientCampaigns = campaigns.filter((row) => row.client_id === client.id);
    const linkedIds = new Set(
      clientCampaigns
        .map((campaign) => (campaign.internal_review_todo_id || "").trim())
        .filter(Boolean)
    );
    const emailTodos = todos.filter(
      (todo) =>
        todo.clientId === client.id &&
        todo.workType === "email" &&
        (todoInPeriod(todo, period) || linkedIds.has(todo.id))
    );
    const quota = client.monthly_email_quota || 0;
    const delivered = deliveredByClient.get(client.id) || 0;
    let email: ContractedEmail | null = null;
    if (quota > 0) {
      const nakedCampaigns = clientCampaigns
        .filter((campaign) => !campaignTodoId(campaign, emailTodos))
        .map((campaign) => ({ id: campaign.id, title: campaign.title }));
      const campaignsWithTodo = clientCampaigns.length - nakedCampaigns.length;
      const todosCheckedOff = emailTodos.filter((todo) => todo.completed).length;
      const missingSlots = Math.max(0, quota - emailTodos.length);
      email = {
        quota,
        delivered,
        campaigns: clientCampaigns.length,
        campaignsWithTodo,
        todos: emailTodos.length,
        todosCheckedOff,
        missingSlots,
        nakedCampaigns,
        met: delivered >= quota,
      };
    }

    const clientAutomations = automations
      .filter((row) => row.client_id === client.id)
      .map((row) => automationLine(row, client.id, todos));
    const clientDeliverables = deliverables
      .filter((row) => row.client_id === client.id)
      .map((row) => {
        const workType = deliverableWorkType(row);
        if (workType === "other") return null;
        if (workType === "email" && quota > 0) return null;
        const linked = linksByDeliverable.get(row.id) || [];
        const linkedTodo = linked.map((id) => byId.get(id)).find(Boolean) || null;
        const matched = linkedTodo || findTodoForName(todos, client.id, row.name);
        return lineFromTodo(row.id, row.name, matched);
      })
      .filter((row): row is ContractedAutomation => Boolean(row));

    // A client with no email quota and no automations has nothing contracted to show.
    if (quota <= 0 && clientAutomations.length === 0) continue;
    const emailMet = !email || email.met;
    const autoMet = clientAutomations.every((row) => row.live);
    const met = emailMet && autoMet;
    const today = hubToday(now);
    const day = Number(today.slice(8, 10)) || 1;
    const emailPace = quota > 0 ? contractPace(quota, delivered, day, daysInPeriod(period)) : null;
    const liveCount = clientAutomations.filter((row) => row.live).length;
    const autoPace = clientAutomations.length ? automationPace(clientAutomations.length, liveCount) : null;
    const pace = worsePace(emailPace, autoPace);
    const names = deliverables.filter((row) => row.client_id === client.id).map((row) => row.name);
    const basecamp = matchContractedEmailTodo(
      todos.filter((todo) => todo.clientId === client.id),
      names
    );
    out.push({
      clientId: client.id,
      clientName: client.name,
      projectId: client.basecamp_project_id || "",
      email,
      automations: clientAutomations,
      deliverables: clientDeliverables,
      basecampTodo: basecamp
        ? { id: basecamp.id, title: basecamp.title, appUrl: basecamp.appUrl, completed: basecamp.completed }
        : null,
      boardSaysMet: boardMet.has(client.id),
      met,
      pace: pace.status,
      paceLabel: pace.label,
    });
  }

  out.sort((a, b) => Number(a.met) - Number(b.met) || a.clientName.localeCompare(b.clientName));
  return { period, clients: out };
}

function campaignTodoId(campaign: CampaignRow, emailTodos: HubTodo[]): string | null {
  const explicit = (campaign.internal_review_todo_id || "").trim();
  if (explicit) return explicit;
  const match = emailTodos.find((todo) => looseMatch(todo.title, campaign.title));
  return match?.id || null;
}

function automationLine(row: AutomationRow, clientId: string, todos: HubTodo[]): ContractedAutomation {
  return lineFromTodo(row.id, row.name, findTodoForName(todos, clientId, row.name), row.status);
}

function lineFromTodo(id: string, name: string, todo: HubTodo | null, status = ""): ContractedAutomation {
  const live = status === "live";
  return {
    id,
    name,
    status,
    live,
    todoId: todo?.id || null,
    todoTitle: todo?.title || null,
    checkedOff: Boolean(todo?.completed),
    met: status ? live : Boolean(todo?.completed),
  };
}

function worsePace(
  email: { status: PaceStatus; label: string } | null,
  automation: { status: PaceStatus; label: string } | null
): { status: PaceStatus; label: string } {
  if (!email) return automation || { status: "no_quota", label: "No quota set" };
  if (!automation) return email;
  const rank: Record<PaceStatus, number> = { behind: 0, on_track: 1, met: 2, no_quota: 3 };
  return rank[email.status] <= rank[automation.status] ? email : automation;
}

/** Same email count the Lifecycle board uses: client-reached emails this month, not Basecamp checkoffs. */
function deskDeliveredByClient(period: string): Map<string, number> {
  const deliveredSql = campaignCountsAsDeliveredSql("c");
  const rows = getDb()
    .prepare(
      `SELECT c.id, c.title, c.client_id, c.status, c.approved_channel, c.presentation,
              c.basecamp_approval_sent_at,
              SUM(CASE WHEN e.kind = 'email' THEN 1 ELSE 0 END) AS email_count
         FROM campaigns c
         JOIN campaign_emails e
           ON e.campaign_id = c.id AND e.kind IN ('email', 'sms')
        WHERE c.archived_at IS NULL
          AND ${rowOmitsArchivedClient("c.client_id", "c.client_name")}
          AND ${deliveredSql.clause}
          AND (
            c.board_period = ?
            OR (c.board_period IS NULL AND strftime('%Y-%m', c.created_at) = ?)
          )
        GROUP BY c.id
       HAVING COUNT(e.id) > 0`
    )
    .all(...deliveredSql.params, period, period) as Array<{
    id: string;
    title: string;
    client_id: string | null;
    status: string;
    approved_channel: string | null;
    presentation: string | null;
    basecamp_approval_sent_at: string | null;
    email_count: number;
  }>;
  const out = new Map<string, number>();
  for (const row of rows) {
    if (!row.client_id) continue;
    if (!campaignCountsTowardQuota(row.presentation, row.title)) continue;
    if (!campaignReachedClient(row.status, row.approved_channel, row.basecamp_approval_sent_at)) continue;
    out.set(row.client_id, (out.get(row.client_id) || 0) + (Number(row.email_count) || 0));
  }
  return out;
}

export function matchContractedEmailTodo(todos: HubTodo[], deliverableNames: string[]): HubTodo | null {
  let best: { todo: HubTodo; score: number } | null = null;
  for (const todo of todos) {
    const score = emailDeliverableScore(todo.title, deliverableNames);
    if (score <= 0) continue;
    const total = score + (todo.completed ? 0 : 5);
    if (!best || total > best.score) best = { todo, score: total };
  }
  return best?.todo || null;
}

function emailDeliverableScore(title: string, names: string[]): number {
  const normalized = norm(title);
  if (!normalized) return 0;
  if (names.some((name) => norm(name) === normalized)) return 100;
  if (EMAIL_CADENCE_RE.test(title) && CADENCE_COUNT_RE.test(title)) return 90;
  if (names.some((name) => looseMatch(title, name))) return 80;
  if (EMAIL_CADENCE_RE.test(title) || CADENCE_COUNT_RE.test(title)) return 60;
  return 0;
}

export function buildHubRadar(viewer: HubViewer, now = new Date()): HubRadar {
  const watched = listHubTodos(viewer, now).filter((todo) => !todo.completed);
  const overdue = watched.filter((todo) => todo.status === "overdue");
  const dueSoon = watched.filter((todo) => todo.status === "due_soon");
  const scoped = viewer.person === ASSIGNED_CAMPAIGN_ACCOUNT;
  const campaigns = scoped ? assignedCampaignIds(viewer.person!) : null;
  const clients = scoped ? assignedClientIds(viewer.person!) : null;
  const approvals = listRelevantApprovals(now).filter(row => !campaigns || campaigns.has(row.id));
  const threads = listRelevantThreads(now).filter(row => !clients || (row.client_id && clients.has(row.client_id)));
  const lines: RadarLine[] = [];
  const push = (line: RadarLine) => {
    if (lines.length >= PRIORITY_CAP) return;
    lines.push(line);
  };
  for (const todo of overdue) {
    push({
      id: `overdue:${todo.id}`,
      kind: "overdue",
      title: todo.title,
      meta: `${todo.clientName || todo.projectName || "No client"} · overdue`,
      href: todo.appUrl,
      todoId: todo.id,
      clientId: todo.clientId,
    });
  }
  for (const todo of dueSoon) {
    push({
      id: `due:${todo.id}`,
      kind: "due_soon",
      title: todo.title,
      meta: `${todo.clientName || todo.projectName || "No client"} · due ${todo.dueOn}`,
      href: todo.appUrl,
      todoId: todo.id,
      clientId: todo.clientId,
    });
  }
  for (const approval of approvals) {
    push({
      id: `approval:${approval.id}`,
      kind: "approval",
      title: approval.title,
      meta: `${approval.clientName || "Client"} · waiting ${approval.waitingDays}d`,
      href: `/admin/campaigns/${approval.id}`,
      todoId: null,
      clientId: approval.clientId,
    });
  }
  for (const thread of threads) {
    push({
      id: `thread:${thread.id}`,
      kind: "thread",
      title: thread.title,
      meta: `${thread.client_name || "Client"} · waiting on a reply`,
      href: thread.app_url,
      todoId: null,
      clientId: thread.client_id,
    });
  }
  return {
    overdue: overdue.length,
    dueSoon: dueSoon.length,
    staleApprovals: approvals.length,
    awaitingReply: threads.length,
    lines,
  };
}

type RelevantApproval = {
  id: string;
  title: string;
  clientId: string | null;
  clientName: string;
  waitingDays: number;
};

function listRelevantApprovals(now: Date): RelevantApproval[] {
  const rows = getDb()
    .prepare(
      `SELECT c.id, c.title, c.client_id, c.client_name, c.updated_at
         FROM campaigns c
        WHERE c.archived_at IS NULL
          AND c.status = 'in_review'
          AND ${rowOmitsArchivedClient("c.client_id", "c.client_name")}
        ORDER BY c.updated_at ASC`
    )
    .all() as Array<{
    id: string;
    title: string;
    client_id: string | null;
    client_name: string;
    updated_at: string;
  }>;
  const nowMs = now.getTime();
  return rows.flatMap((row) => {
    if (NOISE_TITLE_RE.test(row.title) || NOISE_TITLE_RE.test(row.client_name || "")) return [];
    const waitingDays = Math.max(0, Math.floor((nowMs - Date.parse(row.updated_at)) / 86_400_000));
    if (waitingDays <= STALE_APPROVAL_DAYS || waitingDays > STALE_APPROVAL_MAX_DAYS) return [];
    return [{
      id: row.id,
      title: row.title,
      clientId: row.client_id,
      clientName: row.client_name,
      waitingDays,
    }];
  });
}

type RelevantThread = {
  id: string;
  client_id: string | null;
  client_name: string;
  title: string;
  app_url: string;
};

function listRelevantThreads(now: Date): RelevantThread[] {
  const since = new Date(now.getTime() - REPLY_WINDOW_DAYS * 86_400_000).toISOString();
  const rows = getDb()
    .prepare(
      `SELECT m.id, m.client_id, m.client_name, m.title, m.app_url
         FROM basecamp_client_messages m
        WHERE m.awaiting_reply = 1
          AND m.last_client_at >= ?
          AND ${rowOmitsArchivedClient("m.client_id", "m.client_name")}
        ORDER BY m.last_client_at DESC`
    )
    .all(since) as Array<{
    id: string;
    client_id: string | null;
    client_name: string;
    title: string;
    app_url: string;
  }>;
  return rows.filter((row) => !NOISE_TITLE_RE.test(row.title) && !NOISE_TITLE_RE.test(row.client_name || ""));
}

export function capacityForWeek(weekStart: string): CapacityRow[] {
  const end = addWeeks(weekStart, 1);
  const rows = getDb()
    .prepare(
      `SELECT person, COALESCE(SUM(hours), 0) AS hours
         FROM forecast_tasks
        WHERE task_date >= ? AND task_date < ?
        GROUP BY person`
    )
    .all(weekStart, end) as Array<{ person: string; hours: number }>;
  const planned = new Map(rows.map((row) => [row.person, row.hours || 0]));
  return PEOPLE.map((person) => {
    const hours = Math.round((planned.get(person.slug) || 0) * 100) / 100;
    return {
      slug: person.slug,
      label: person.label,
      planned: hours,
      remaining: Math.round((WEEKLY_CAPACITY_HOURS - hours) * 100) / 100,
      emailTeam: personTeam(person.slug) === "email",
    };
  });
}

export function pickAssignee(weekStart: string): {
  slug: string;
  label: string;
  remaining: number;
  atCapacity: boolean;
  note: string;
} {
  const rows = capacityForWeek(weekStart);
  const openEmail = rows
    .filter((row) => row.emailTeam && row.remaining >= 1)
    .sort((a, b) => b.remaining - a.remaining || a.label.localeCompare(b.label));
  const ranked = [...rows].sort((a, b) => {
    if (b.remaining !== a.remaining) return b.remaining - a.remaining;
    if (a.emailTeam !== b.emailTeam) return a.emailTeam ? -1 : 1;
    return a.label.localeCompare(b.label);
  });
  const chosen = openEmail[0] || ranked[0];
  const atCapacity = !chosen || chosen.remaining < 1;
  const note = !chosen
    ? "No teammate is on the roster."
    : atCapacity
      ? `Everyone is at capacity this week. Least loaded is ${chosen.label} (${formatHours(chosen.remaining)}h open).`
      : `${chosen.label} has ${formatHours(chosen.remaining)}h open this week.`;
  return {
    slug: chosen?.slug || "michael",
    label: chosen?.label || "Michael",
    remaining: chosen?.remaining || 0,
    atCapacity,
    note,
  };
}

function suggestionDue(now: Date): string {
  const today = hubToday(now);
  const end = periodEnd(currentPeriod(now));
  return end >= today ? end : today;
}

export function commandSuggestions(now = new Date(), weekStart = currentWeek()): CommandSuggestion[] {
  const report = buildContractedCheckIn(now);
  const assignee = pickAssignee(weekStart);
  const suggestions: CommandSuggestion[] = [];
  const dueOn = suggestionDue(now);

  for (const client of report.clients) {
    if (client.email) {
      for (const campaign of client.email.nakedCampaigns) {
        suggestions.push(
          createSuggestion({
            id: `create:${client.clientId}:campaign:${campaign.id}`,
            client,
            assignee,
            dueOn,
            title: campaign.title,
            detail: `${campaign.title} is on the desk for ${client.clientName} and has no Basecamp to-do.`,
            listName: "Emails",
          })
        );
      }
      const generic = Math.max(0, client.email.missingSlots - client.email.nakedCampaigns.length);
      for (let index = 1; index <= generic; index += 1) {
        suggestions.push(
          createSuggestion({
            id: `create:${client.clientId}:email:${index}`,
            client,
            assignee,
            dueOn,
            title: `Contracted email ${index} — ${client.clientName}`,
            detail: `${client.clientName} is short ${client.email.missingSlots} contracted email to-do${client.email.missingSlots === 1 ? "" : "s"} this period.`,
            listName: "Emails",
          })
        );
      }
    }
    for (const automation of client.automations) {
      if (automation.todoId) continue;
      suggestions.push(
        createSuggestion({
          id: `create:${client.clientId}:automation:${automation.id}`,
          client,
          assignee,
          dueOn,
          title: automation.name,
          detail: `${automation.name} is contracted for ${client.clientName} and has no Basecamp to-do.`,
          listName: "Automations",
        })
      );
    }
    for (const deliverable of client.deliverables) {
      if (deliverable.todoId) continue;
      suggestions.push(
        createSuggestion({
          id: `create:${client.clientId}:deliverable:${deliverable.id}`,
          client,
          assignee,
          dueOn,
          title: deliverable.name,
          detail: `${deliverable.name} is contracted for ${client.clientName} and has no Basecamp to-do.`,
          listName: "Tasks",
        })
      );
    }
  }

  const nudgeTodos = allHubTodos(now)
    .filter((todo) => todo.workType === "email" || todo.workType === "automation")
    .filter((todo) => todo.status === "overdue" || todo.status === "due_soon" || (todo.completed && todo.needsTime))
    .sort(compareTodos)
    .slice(0, 12);
  for (const todo of nudgeTodos) {
    const note =
      todo.status === "overdue"
        ? `${todo.title} is overdue. Checking in here so it doesn't slip.`
        : todo.status === "due_soon"
          ? `${todo.title} is due within 48 hours. Checking in here so it doesn't slip.`
          : `${todo.title} has no time logged. Please log the hours on this to-do when you can.`;
    suggestions.push({
      id: `nudge:${todo.id}`,
      kind: "nudge",
      title: todo.title,
      detail: note,
      summary: note,
      clientId: todo.clientId,
      clientName: todo.clientName,
      projectId: todo.projectId,
      todoId: todo.id,
      assignee: null,
      assigneeLabel: "",
      dueOn: todo.dueOn,
      note,
      listName: todo.listName || "Tasks",
      atCapacity: false,
      capacityNote: "Basecamp comment only. No email is sent.",
    });
  }

  const handled = new Set(handledSuggestionIds());
  return suggestions.filter((suggestion) => !handled.has(suggestion.id)).slice(0, 24);
}

function createSuggestion(input: {
  id: string;
  client: ContractedClient;
  assignee: ReturnType<typeof pickAssignee>;
  dueOn: string;
  title: string;
  detail: string;
  listName: string;
}): CommandSuggestion {
  return {
    id: input.id,
    kind: "create_todo",
    title: input.title,
    detail: input.detail,
    summary: input.detail,
    clientId: input.client.clientId,
    clientName: input.client.clientName,
    projectId: input.client.projectId || null,
    todoId: null,
    assignee: input.assignee.slug,
    assigneeLabel: input.assignee.label,
    dueOn: input.dueOn,
    note: "",
    listName: input.listName,
    atCapacity: input.assignee.atCapacity,
    capacityNote: input.assignee.note,
  };
}

function handledSuggestionIds(): string[] {
  const rows = getDb()
    .prepare(`SELECT suggestion_id FROM hub_command_actions`)
    .all() as Array<{ suggestion_id: string }>;
  return rows.map((row) => row.suggestion_id).filter(Boolean);
}

type Payload = {
  suggestionId: string;
  kind: "create_todo" | "nudge";
  title: string;
  summary: string;
  clientId: string | null;
  clientName: string;
  projectId: string | null;
  todoId: string | null;
  assignee: string | null;
  dueOn: string | null;
  note: string;
  listName: string;
};

function payloadFromSuggestion(suggestion: CommandSuggestion): Payload {
  return {
    suggestionId: suggestion.id,
    kind: suggestion.kind,
    title: suggestion.title,
    summary: suggestion.summary,
    clientId: suggestion.clientId,
    clientName: suggestion.clientName,
    projectId: suggestion.projectId,
    todoId: suggestion.todoId,
    assignee: suggestion.assignee,
    dueOn: suggestion.dueOn,
    note: suggestion.note,
    listName: suggestion.listName,
  };
}

function readPayload(raw: string): Payload {
  try {
    const parsed = JSON.parse(raw) as Partial<Payload>;
    return {
      suggestionId: parsed.suggestionId || "",
      kind: parsed.kind === "nudge" ? "nudge" : "create_todo",
      title: parsed.title || "",
      summary: parsed.summary || "",
      clientId: parsed.clientId || null,
      clientName: parsed.clientName || "",
      projectId: parsed.projectId || null,
      todoId: parsed.todoId || null,
      assignee: parsed.assignee || null,
      dueOn: parsed.dueOn || null,
      note: parsed.note || "",
      listName: parsed.listName || "Tasks",
    };
  } catch {
    return {
      suggestionId: "",
      kind: "nudge",
      title: "",
      summary: "",
      clientId: null,
      clientName: "",
      projectId: null,
      todoId: null,
      assignee: null,
      dueOn: null,
      note: "",
      listName: "Tasks",
    };
  }
}

type ActionRow = {
  id: string;
  suggestion_id: string;
  kind: string;
  status: string;
  payload: string;
  summary: string;
  client_id: string | null;
  todo_id: string | null;
  created_at: string;
};

function queueItem(row: ActionRow): CommandQueueItem {
  const payload = readPayload(row.payload);
  return {
    id: row.id,
    suggestionId: row.suggestion_id,
    kind: row.kind === "nudge" ? "nudge" : "create_todo",
    status: row.status,
    summary: row.summary || payload.summary,
    clientId: row.client_id,
    clientName: payload.clientName,
    projectId: payload.projectId,
    todoId: row.todo_id,
    assignee: payload.assignee,
    dueOn: payload.dueOn,
    note: payload.note,
    title: payload.title,
    listName: payload.listName,
    createdAt: row.created_at,
  };
}

export function listCommandQueue(): CommandQueueItem[] {
  const rows = getDb()
    .prepare(
      `SELECT * FROM hub_command_actions
        WHERE status = 'queued'
        ORDER BY created_at ASC`
    )
    .all() as ActionRow[];
  return rows.map(queueItem);
}

export function buildCommandCenter(now = new Date(), weekStart = currentWeek()): CommandCenter {
  return {
    generatedAt: now.toISOString(),
    period: currentPeriod(now),
    weekStart,
    capacity: capacityForWeek(weekStart),
    suggestions: commandSuggestions(now, weekStart),
    queue: listCommandQueue(),
  };
}

export type CommandResult =
  | { ok: true; center: CommandCenter; item?: CommandQueueItem }
  | { ok: false; error: string };

export type CommandDeps = {
  createTodo: (input: {
    projectId: string;
    title: string;
    description?: string;
    assigneeIds: number[];
    dueOn?: string | null;
    listName?: string;
  }) => Promise<{ ok: true; todoId: string; todoUrl: string } | { ok: false; error: string }>;
  comment: (projectId: string, todoId: string, html: string) => Promise<{ ok: boolean; error?: string }>;
  assigneeId: (slug: string) => number | null;
};

function defaultAssigneeId(slug: string): number | null {
  const row = getDb()
    .prepare(`SELECT bc_person_id FROM basecamp_connections WHERE person = ?`)
    .get(slug) as { bc_person_id: number } | undefined;
  if (!row?.bc_person_id) return null;
  return row.bc_person_id;
}

export function defaultCommandDeps(actor: string): CommandDeps | { ok: false; error: string } {
  const identity = writeIdentity(actor === "manager" ? null : actor);
  if (!identity) return { ok: false, error: "Connect Basecamp before running a queued action." };
  return {
    createTodo: async (input) => {
      const result = await createAssignedTodo({
        projectId: input.projectId,
        title: input.title,
        description: input.description,
        assigneeIds: input.assigneeIds,
        dueOn: input.dueOn,
        listName: input.listName,
        notify: input.assigneeIds.length > 0,
        identity,
      });
      if (!result.ok) return result;
      return { ok: true, todoId: result.todoId, todoUrl: result.todoUrl };
    },
    comment: async (projectId, todoId, html) => {
      const result = await commentOnCard(projectId, todoId, html, identity);
      return { ok: result.ok, error: result.error };
    },
    assigneeId: defaultAssigneeId,
  };
}

function writeIdentity(person: string | null): BcIdentity | null {
  if (person && person !== "manager" && hasConnection(person)) return asPerson(person);
  if (basecampConnected()) return SERVICE;
  return null;
}

export async function postCommandCenter(
  input:
    | { op: "enqueue"; suggestionId: string; actor: string; now?: Date; weekStart?: string }
    | {
        op: "edit";
        id: string;
        actor: string;
        patch: { assignee?: string; dueOn?: string | null; note?: string; summary?: string };
        now?: Date;
        weekStart?: string;
      }
    | { op: "dismiss"; id: string; actor: string; now?: Date; weekStart?: string }
    | { op: "execute"; id: string; actor: string; now?: Date; weekStart?: string; deps?: CommandDeps },
): Promise<CommandResult> {
  const now = input.now || new Date();
  const weekStart = input.weekStart || currentWeek();
  if (input.op === "enqueue") return enqueueSuggestion(input.suggestionId, input.actor, now, weekStart);
  if (input.op === "edit") return editQueued(input.id, input.patch, now, weekStart);
  if (input.op === "dismiss") return dismissQueued(input.id, now, weekStart);
  const deps = input.deps || defaultCommandDeps(input.actor);
  if ("error" in deps) return deps;
  return executeQueued(input.id, deps, now, weekStart);
}

function enqueueSuggestion(suggestionId: string, actor: string, now: Date, weekStart: string): CommandResult {
  const existing = getDb()
    .prepare(`SELECT * FROM hub_command_actions WHERE suggestion_id = ?`)
    .get(suggestionId) as ActionRow | undefined;
  if (existing) {
    if (existing.status === "queued") {
      return { ok: true, center: buildCommandCenter(now, weekStart), item: queueItem(existing) };
    }
    return { ok: false, error: "That suggestion was already handled." };
  }
  const suggestion = commandSuggestions(now, weekStart).find((item) => item.id === suggestionId);
  if (!suggestion) return { ok: false, error: "That suggestion is no longer open." };
  const id = nanoid(12);
  const ts = nowIso();
  const payload = payloadFromSuggestion(suggestion);
  getDb()
    .prepare(
      `INSERT INTO hub_command_actions
        (id, suggestion_id, kind, status, payload, summary, client_id, todo_id, created_by, created_at, updated_at)
       VALUES (?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      id,
      suggestion.id,
      suggestion.kind,
      JSON.stringify(payload),
      suggestion.summary,
      suggestion.clientId,
      suggestion.todoId,
      actor,
      ts,
      ts
    );
  const row = getDb().prepare(`SELECT * FROM hub_command_actions WHERE id = ?`).get(id) as ActionRow;
  return { ok: true, center: buildCommandCenter(now, weekStart), item: queueItem(row) };
}

function editQueued(
  id: string,
  patch: { assignee?: string; dueOn?: string | null; note?: string; summary?: string },
  now: Date,
  weekStart: string
): CommandResult {
  const row = getDb().prepare(`SELECT * FROM hub_command_actions WHERE id = ?`).get(id) as ActionRow | undefined;
  if (!row) return { ok: false, error: "That queued action is gone." };
  if (row.status !== "queued") return { ok: false, error: "Only a queued action can be edited." };
  const payload = readPayload(row.payload);
  if (patch.assignee !== undefined) {
    const slug = patch.assignee.trim();
    if (slug && !PEOPLE.some((person) => person.slug === slug)) {
      return { ok: false, error: "That assignee isn't on the roster." };
    }
    payload.assignee = slug || null;
  }
  if (patch.dueOn !== undefined) {
    const due = (patch.dueOn || "").trim();
    if (due && !DATE_RE.test(due)) return { ok: false, error: "Use a YYYY-MM-DD due date." };
    payload.dueOn = due || null;
  }
  if (patch.note !== undefined) payload.note = patch.note.trim();
  if (patch.summary !== undefined) payload.summary = patch.summary.trim();
  const summary = payload.summary || row.summary;
  getDb()
    .prepare(
      `UPDATE hub_command_actions
          SET payload = ?, summary = ?, updated_at = ?
        WHERE id = ?`
    )
    .run(JSON.stringify(payload), summary, nowIso(), id);
  const next = getDb().prepare(`SELECT * FROM hub_command_actions WHERE id = ?`).get(id) as ActionRow;
  return { ok: true, center: buildCommandCenter(now, weekStart), item: queueItem(next) };
}

function dismissQueued(id: string, now: Date, weekStart: string): CommandResult {
  const row = getDb().prepare(`SELECT * FROM hub_command_actions WHERE id = ?`).get(id) as ActionRow | undefined;
  if (!row) return { ok: false, error: "That queued action is gone." };
  if (row.status !== "queued") return { ok: false, error: "Only a queued action can be dismissed." };
  const ts = nowIso();
  getDb()
    .prepare(
      `UPDATE hub_command_actions
          SET status = 'dismissed', updated_at = ?, resolved_at = ?
        WHERE id = ?`
    )
    .run(ts, ts, id);
  return { ok: true, center: buildCommandCenter(now, weekStart) };
}

async function executeQueued(
  id: string,
  deps: CommandDeps,
  now: Date,
  weekStart: string
): Promise<CommandResult> {
  const row = getDb().prepare(`SELECT * FROM hub_command_actions WHERE id = ?`).get(id) as ActionRow | undefined;
  if (!row) return { ok: false, error: "That queued action is gone." };
  if (row.status !== "queued") return { ok: false, error: "Only a queued action can run." };
  const payload = readPayload(row.payload);
  if (payload.kind === "nudge" || row.kind === "nudge") {
    if (!payload.projectId || !payload.todoId) {
      return { ok: false, error: "That nudge is missing its Basecamp to-do." };
    }
    const comment = await deps.comment(payload.projectId, payload.todoId, commentHtml(payload.note || payload.summary));
    if (!comment.ok) return { ok: false, error: comment.error || "Basecamp didn't accept the comment." };
  } else {
    if (!payload.projectId) return { ok: false, error: "That client has no Basecamp project." };
    const assigneeId = payload.assignee ? deps.assigneeId(payload.assignee) : null;
    if (payload.assignee && !assigneeId) {
      return {
        ok: false,
        error: `${personLabel(payload.assignee)} isn't connected to Basecamp, so the to-do can't be assigned yet.`,
      };
    }
    const created = await deps.createTodo({
      projectId: payload.projectId,
      title: payload.title,
      description: payload.summary,
      assigneeIds: assigneeId ? [assigneeId] : [],
      dueOn: payload.dueOn,
      listName: payload.listName || "Tasks",
    });
    if (!created.ok) return created;
    rememberCreatedTodo({
      id: created.todoId,
      projectId: payload.projectId,
      projectName: payload.clientName,
      clientId: payload.clientId,
      clientName: payload.clientName,
      title: payload.title,
      listName: payload.listName || "Tasks",
      appUrl: created.todoUrl,
      dueOn: payload.dueOn,
      assigneeSlugs: payload.assignee ? [payload.assignee] : [],
    });
  }
  const ts = nowIso();
  getDb()
    .prepare(
      `UPDATE hub_command_actions
          SET status = 'executed', updated_at = ?, resolved_at = ?
        WHERE id = ?`
    )
    .run(ts, ts, id);
  return { ok: true, center: buildCommandCenter(now, weekStart) };
}

function rememberCreatedTodo(input: {
  id: string;
  projectId: string;
  projectName: string;
  clientId: string | null;
  clientName: string;
  title: string;
  listName: string;
  appUrl: string;
  dueOn: string | null;
  assigneeSlugs: string[];
}) {
  const ts = nowIso();
  getDb()
    .prepare(
      `INSERT INTO basecamp_todos
        (id, project_id, client_id, client_name, project_name, title, list_name, app_url,
         due_on, completed, completed_at, assignee_ids, assignee_slugs, kind, source, synced_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '', '', ?, 'todo', 'project', ?)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title,
         due_on = excluded.due_on,
         app_url = excluded.app_url,
         assignee_slugs = excluded.assignee_slugs,
         synced_at = excluded.synced_at`
    )
    .run(
      input.id,
      input.projectId,
      input.clientId,
      input.clientName,
      input.projectName,
      input.title,
      input.listName,
      input.appUrl,
      input.dueOn,
      joinList(input.assigneeSlugs),
      ts
    );
}

export type HubActionDeps = {
  completeTodo: (projectId: string, todoId: string) => Promise<{ ok: boolean; error?: string }>;
  updateDue: (input: {
    projectId: string;
    id: string;
    kind: HubTodoKind;
    dueOn: string | null;
  }) => Promise<{ ok: boolean; error?: string }>;
  comment: (projectId: string, todoId: string, html: string) => Promise<{ ok: boolean; error?: string }>;
};

export function defaultHubActionDeps(person: string | null): HubActionDeps | { ok: false; error: string } {
  const identity = writeIdentity(person);
  if (!identity) return { ok: false, error: "Connect Basecamp before updating a to-do." };
  return {
    completeTodo: (projectId, todoId) => completeTodo(projectId, todoId, identity),
    updateDue: (input) => updateAssignmentDue({ ...input, identity }),
    comment: async (projectId, todoId, html) => {
      const result = await commentOnCard(projectId, todoId, html, identity);
      return { ok: result.ok, error: result.error };
    },
  };
}

export async function applyHubTodoAction(
  input: {
    op: "complete" | "due" | "comment";
    todoId: string;
    dueOn?: string | null;
    body?: string;
    person: string | null;
    now?: Date;
    deps?: HubActionDeps;
  }
): Promise<{ ok: true; todo: HubTodo } | { ok: false; error: string }> {
  const row = getDb().prepare(`SELECT * FROM basecamp_todos WHERE id = ?`).get(input.todoId) as TodoRow | undefined;
  if (!row) return { ok: false, error: "That to-do isn't in the cache. Refresh and try again." };
  const deps = input.deps || defaultHubActionDeps(input.person);
  if ("error" in deps) return deps;
  const now = input.now || new Date();

  if (input.op === "complete") {
    const result = await deps.completeTodo(row.project_id, row.id);
    if (!result.ok) return { ok: false, error: result.error || "Basecamp didn't complete that to-do." };
    getDb()
      .prepare(
        `UPDATE basecamp_todos
            SET completed = 1, completed_at = ?, synced_at = ?
          WHERE id = ?`
      )
      .run(nowIso(), nowIso(), row.id);
  } else if (input.op === "due") {
    const due = (input.dueOn || "").trim();
    if (due && !DATE_RE.test(due)) return { ok: false, error: "Use a YYYY-MM-DD due date." };
    const result = await deps.updateDue({
      projectId: row.project_id,
      id: row.id,
      kind: asKind(row.kind),
      dueOn: due || null,
    });
    if (!result.ok) return { ok: false, error: result.error || "Basecamp didn't update that due date." };
    getDb()
      .prepare(`UPDATE basecamp_todos SET due_on = ?, synced_at = ? WHERE id = ?`)
      .run(due || null, nowIso(), row.id);
  } else {
    const body = (input.body || "").trim();
    if (!body) return { ok: false, error: "Write a comment before posting it." };
    const result = await deps.comment(row.project_id, row.id, commentHtml(body));
    if (!result.ok) return { ok: false, error: result.error || "Basecamp didn't accept the comment." };
  }

  const todo = allHubTodos(now).find((item) => item.id === row.id);
  if (!todo) return { ok: false, error: "The to-do updated, but it is no longer in the cache." };
  return { ok: true, todo };
}

export type HubSyncTodo = {
  id: string;
  title: string;
  listName?: string;
  appUrl?: string;
  dueOn?: string | null;
  startsOn?: string | null;
  completed?: boolean;
  completedAt?: string | null;
  assigneeIds?: number[];
  assigneeNames?: string[];
  kind?: string;
};

export type HubSyncAssignment = {
  id: string;
  title: string;
  kind: string;
  projectId: string;
  projectName: string;
  list: string;
  dueOn: string | null;
  appUrl: string;
};

type Draft = {
  id: string;
  projectId: string;
  projectName: string;
  clientId: string | null;
  clientName: string;
  title: string;
  listName: string;
  appUrl: string;
  dueOn: string | null;
  startsOn: string | null;
  completed: boolean;
  completedAt: string;
  assigneeIds: string[];
  assigneeSlugs: string[];
  kind: string;
  source: "assignment" | "project" | "both";
};

export function collectSyncDrafts(input: {
  person: string | null;
  clients: Array<{ id: string; name: string; projectId: string }>;
  assignments: HubSyncAssignment[];
  projects: Array<{ projectId: string; todos: HubSyncTodo[] }>;
  profiles?: AssigneeProfile[];
}): { drafts: Draft[]; sweptProjectIds: string[] } {
  const byProject = new Map(input.clients.map((client) => [client.projectId, client]));
  const profiles = input.profiles || assigneeProfiles();
  const personSlug = input.person ? canonicalAssigneeSlug(input.person) : "";
  const merged = new Map<string, Draft>();

  const put = (draft: Draft) => {
    const prev = merged.get(draft.id);
    if (!prev) {
      merged.set(draft.id, draft);
      return;
    }
    merged.set(draft.id, {
      ...prev,
      projectName: draft.projectName || prev.projectName,
      clientId: draft.clientId || prev.clientId,
      clientName: draft.clientName || prev.clientName,
      title: draft.title || prev.title,
      listName: draft.listName || prev.listName,
      appUrl: draft.appUrl || prev.appUrl,
      dueOn: draft.dueOn ?? prev.dueOn,
      startsOn: draft.startsOn ?? prev.startsOn,
      completed: draft.completed,
      completedAt: draft.completedAt || prev.completedAt,
      assigneeIds: joinList([...prev.assigneeIds, ...draft.assigneeIds]).split(",").filter(Boolean),
      assigneeSlugs: joinList([...prev.assigneeSlugs, ...draft.assigneeSlugs]).split(",").filter(Boolean),
      kind: draft.kind || prev.kind,
      source: prev.source === draft.source ? prev.source : "both",
    });
  };

  for (const assignment of input.assignments) {
    if (!assignment.id || !assignment.title) continue;
    if (
      isTemplateLibraryProject(assignment.projectName) ||
      hasTemplatePlaceholder(assignment.title) ||
      hasTemplatePlaceholder(assignment.projectName)
    ) {
      continue;
    }
    const client = byProject.get(assignment.projectId);
    put({
      id: assignment.id,
      projectId: assignment.projectId,
      projectName: assignment.projectName || client?.name || "",
      clientId: client?.id || null,
      clientName: client?.name || assignment.projectName || "",
      title: assignment.title,
      listName: assignment.list || "",
      appUrl: assignment.appUrl || basecampTodoAppUrl(assignment.projectId, assignment.id),
      dueOn: assignment.dueOn,
      startsOn: null,
      completed: false,
      completedAt: "",
      assigneeIds: [],
      assigneeSlugs: personSlug ? [personSlug] : [],
      kind: assignment.kind || "todo",
      source: "assignment",
    });
  }

  const sweptProjectIds: string[] = [];
  for (const project of input.projects) {
    if (!project.todos.length) continue;
    sweptProjectIds.push(project.projectId);
    const client = byProject.get(project.projectId);
    for (const todo of project.todos) {
      if (!todo.id || !todo.title.trim()) continue;
      if (hasTemplatePlaceholder(todo.title)) continue;
      const completed = Boolean(todo.completed) || Boolean((todo.completedAt || "").trim());
      put({
        id: todo.id,
        projectId: project.projectId,
        projectName: client?.name || "",
        clientId: client?.id || null,
        clientName: client?.name || "",
        title: todo.title.trim(),
        listName: todo.listName || "",
        appUrl: todo.appUrl || basecampTodoAppUrl(project.projectId, todo.id),
        dueOn: todo.dueOn || null,
        startsOn: todo.startsOn || null,
        completed,
        completedAt: (todo.completedAt || "").trim(),
        assigneeIds: (todo.assigneeIds || []).map(String),
        assigneeSlugs: slugsForAssignees(
          { assigneeIds: todo.assigneeIds, assigneeNames: todo.assigneeNames },
          profiles
        ),
        kind: todo.kind || "todo",
        source: "project",
      });
    }
  }

  return { drafts: [...merged.values()], sweptProjectIds };
}

export function persistHubSync(input: { drafts: Draft[]; sweptProjectIds: string[] }): {
  stored: number;
  removed: number;
} {
  const db = getDb();
  const ts = nowIso();
  const existing = db.prepare(`SELECT id, assignee_slugs, assignee_ids FROM basecamp_todos`).all() as Array<{
    id: string;
    assignee_slugs: string;
    assignee_ids: string;
  }>;
  const previous = new Map(existing.map((row) => [row.id, row]));
  const upsert = db.prepare(
    `INSERT INTO basecamp_todos
      (id, project_id, client_id, client_name, project_name, title, list_name, app_url,
       due_on, starts_on, completed, completed_at, assignee_ids, assignee_slugs, kind, source, synced_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       project_id = excluded.project_id,
       client_id = excluded.client_id,
       client_name = excluded.client_name,
       project_name = excluded.project_name,
       title = excluded.title,
       list_name = excluded.list_name,
       app_url = excluded.app_url,
       due_on = excluded.due_on,
       starts_on = excluded.starts_on,
       completed = excluded.completed,
       completed_at = excluded.completed_at,
       assignee_ids = excluded.assignee_ids,
       assignee_slugs = excluded.assignee_slugs,
       kind = excluded.kind,
       source = excluded.source,
       synced_at = excluded.synced_at`
  );
  const run = db.transaction(() => {
    for (const draft of input.drafts) {
      const prev = previous.get(draft.id);
      upsert.run(
        draft.id,
        draft.projectId,
        draft.clientId,
        draft.clientName,
        draft.projectName,
        draft.title,
        draft.listName,
        draft.appUrl,
        draft.dueOn,
        draft.startsOn,
        draft.completed ? 1 : 0,
        draft.completedAt,
        joinList([...(prev ? splitList(prev.assignee_ids) : []), ...draft.assigneeIds]),
        joinList([...(prev ? splitList(prev.assignee_slugs) : []), ...draft.assigneeSlugs]),
        asKind(draft.kind),
        draft.source,
        ts
      );
    }
  });
  run();

  let removed = 0;
  const seenByProject = new Map<string, string[]>();
  for (const draft of input.drafts) {
    const list = seenByProject.get(draft.projectId) || [];
    list.push(draft.id);
    seenByProject.set(draft.projectId, list);
  }
  for (const projectId of input.sweptProjectIds) {
    const ids = seenByProject.get(projectId) || [];
    if (!ids.length) continue;
    const placeholders = ids.map(() => "?").join(", ");
    removed += db
      .prepare(
        `DELETE FROM basecamp_todos
          WHERE project_id = ? AND id NOT IN (${placeholders})`
      )
      .run(projectId, ...ids).changes;
  }
  return { stored: input.drafts.length, removed };
}

async function retryRead<T>(fn:()=>Promise<T>):Promise<T>{
 try{return await fn()}catch(e){
   if(!/timed? ?out|network|fetch failed|ECONNRESET|50[0234]/i.test(String(e)))throw e;
   await new Promise(resolve=>setTimeout(resolve,800));
   return fn();
 }
}
function syncKey(person:string|null){return "hub-sync:"+ (person||"owner")}
function syncState(person:string|null){
 const row=getDb().prepare("SELECT value FROM app_settings WHERE key=?").get(syncKey(person)) as {value:string}|undefined;
 return row?JSON.parse(row.value) as {success?:string;error?:string}:null;
}
export async function syncHubTodos(input?:Parameters<typeof readProjects>[0]){
 if(input?.clients||input?.loadAssignments||input?.loadProjectTodos)return readProjects(input);
 const person=input?.person??null;
 const result=await readProjects(input).catch(()=>({ok:false,stored:0,removed:0,error:"Basecamp refresh failed."}));
 const subject="Basecamp · "+(person||"owner");
 const stamp=new Date().toISOString();
 const state=result.ok?{success:stamp}:{success:syncState(person)?.success,error:result.error};
 getDb().prepare("INSERT INTO app_settings(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at").run(syncKey(person),JSON.stringify(state),stamp);
 if(result.ok)clearFailure("sync",subject);
 else recordFailure({kind:"sync",subject,detail:result.error||"Sync failed",hint:"Refresh Basecamp in the Hub. Check the connection if this continues."});
 return result;
}
async function readProjects(input?: {
  person?: string | null;
  clients?: Array<{ id: string; name: string; projectId: string }>;
  loadAssignments?: (person: string) => Promise<HubSyncAssignment[]>;
  loadProjectTodos?: (
    projectId: string
  ) => Promise<{ open: HubSyncTodo[]; completed: HubSyncTodo[] }>;
}): Promise<{ ok: boolean; error?: string; stored: number; removed: number }> {
  const person = input?.person ?? null;
  const injected = Boolean(input?.clients || input?.loadAssignments || input?.loadProjectTodos);
  if (!injected && person === ASSIGNED_CAMPAIGN_ACCOUNT && !hasConnection(person)) {
    return { ok: false, error: "Connect your own Basecamp account to refresh your work.", stored: 0, removed: 0 };
  }
  if (!injected) {
    const personal = person ? hasConnection(person) : false;
    if (!personal && !basecampConnected()) {
      return { ok: false, error: "Basecamp isn't connected.", stored: 0, removed: 0 };
    }
  }
  const clients =
    input?.clients ||
    loadClients()
      .filter((client) => client.basecamp_project_id.trim())
      .map((client) => ({
        id: client.id,
        name: client.name,
        projectId: client.basecamp_project_id.trim(),
      }));
  const loadAssignments =
    input?.loadAssignments ||
    (async (slug: string) => {
      if (!hasConnection(slug)) return [];
      const rows = await listMyAssignments(asPerson(slug));
      return rows.map(assignmentToSync);
    });
  const loadProjectTodos =
    input?.loadProjectTodos ||
    (async (projectId: string) => {
      const identity: BcIdentity = person && hasConnection(person) ? asPerson(person) : SERVICE;
      const [open, completed] = await Promise.all([
        listProjectTodos(projectId, identity),
        listProjectCompletedTodos(projectId, identity),
      ]);
      return {
        open: open.map((todo) => projectTodoToSync(todo)),
        completed: completed.map((todo) => projectTodoToSync(todo, true)),
      };
    });

  let assignments: HubSyncAssignment[] = [];
  if (person) assignments = await retryRead(()=>loadAssignments(person));
  let missed=0;
  const projects: Array<{ projectId: string; todos: HubSyncTodo[] }> = [];
  for (const client of clients) {
    try {
      const loaded = await retryRead(()=>loadProjectTodos(client.projectId));
      projects.push({
        projectId: client.projectId,
        todos: [...loaded.open, ...loaded.completed],
      });
    } catch {
      missed++;
      // A failed project is left as it was. An empty error must not wipe it.
    }
  }
  const collected = collectSyncDrafts({
    person,
    clients,
    assignments,
    projects,
    profiles: assigneeProfiles(),
  });
  const saved = persistHubSync(collected);
  if(missed)return {ok:false,...saved,error:missed+" Basecamp projects could not refresh. Their saved tasks are still shown."};
  return { ok: true, ...saved };
}

function assignmentToSync(row: BcAssignment): HubSyncAssignment {
  return {
    id: row.id,
    title: row.title,
    kind: row.kind,
    projectId: row.projectId,
    projectName: row.projectName,
    list: row.list,
    dueOn: row.dueOn,
    appUrl: row.appUrl,
  };
}

function projectTodoToSync(todo: BcTodo, completed = false): HubSyncTodo {
  return {
    id: todo.id,
    title: todo.title,
    listName: todo.list,
    appUrl: todo.appUrl,
    dueOn: todo.dueOn,
    startsOn: todo.startsOn,
    completed: completed || Boolean(todo.completedAt),
    completedAt: todo.completedAt,
    assigneeIds: todo.assigneeIds,
    assigneeNames: todo.assigneeNames,
    kind: todo.kind || "todo",
  };
}

export function hubTodoCacheStale(now = new Date()): boolean {
  const synced = latestTodoSyncAt();
  if (!synced) return true;
  const then = Date.parse(synced);
  if (!Number.isFinite(then)) return true;
  return now.getTime() - then >= HUB_TODO_STALE_MS;
}

/**
 * Home's first paint. An empty or stale cache syncs Basecamp before the
 * counts are read, so the owner does not land on zero to-dos until someone
 * presses Refresh.
 */
export async function loadHubHome(
  viewer: HubViewer,
  opts?: {
    now?: Date;
    sync?: (input: { person: string | null }) => Promise<{ ok: boolean; error?: string; stored: number; removed: number }>;
  }
) {
  const now = opts?.now || new Date();
  let error = "";
  if (hubTodoCacheStale(now)) {
    const synced = opts?.sync
      ? await opts.sync({ person: viewer.person })
      : await syncHubTodos({ person: viewer.person });
    if (!synced.ok) error = synced.error || "Couldn't refresh Basecamp.";
  }
  return { ...readHubHome(viewer, now), ...(error ? { error } : {}) };
}

export function readHubHome(viewer: HubViewer, now = new Date()) {
  const lead = isLeadViewer(viewer);
  const contracted = buildContractedCheckIn(now);
  if (viewer.person === ASSIGNED_CAMPAIGN_ACCOUNT) {
    const clients = assignedClientIds(viewer.person);
    contracted.clients = contracted.clients.filter(row => clients.has(row.clientId));
  }
  return {
    syncedAt: latestTodoSyncAt(),
    lastCompleteSync:syncState(viewer.person)?.success,
    syncWarning:syncState(viewer.person)?.error,
    lead,
    viewer: viewer.person,
    people: PEOPLE.map((person) => ({ slug: person.slug, label: person.label })),
    // Leads can filter the pop-up by teammate. Everyone else only receives their own.
    todos: lead ? allHubTodos(now) : listHubTodos(viewer, now),
    radar: buildHubRadar(viewer, now),
    contracted,
  };
}
