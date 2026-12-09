/** Snapshot deliverable entry statuses — shared by fill desk, backfill, and client view. */

import { countsAsDeliverableMet, SNAPSHOT_DELIVERED_STATUSES } from "./deliverable-met";
import { addWeeks } from "./week";

export type SnapshotStatus =
  | "not_started"
  | "in_progress"
  | "scheduled"
  | "sent_for_approval"
  | "completed"
  | "shared"
  | "approved"
  | "canceled";

export const SNAPSHOT_STATUSES: { value: SnapshotStatus; label: string }[] = [
  { value: "not_started", label: "Not started" },
  { value: "in_progress", label: "In progress" },
  { value: "scheduled", label: "Scheduled" },
  { value: "sent_for_approval", label: "Sent for approval" },
  { value: "completed", label: "Completed" },
  { value: "shared", label: "Shared — awaiting approval" },
  { value: "approved", label: "Approved" },
  { value: "canceled", label: "Canceled" },
];

export const SNAPSHOT_STATUS_SHORT: Record<SnapshotStatus, string> = {
  not_started: "—",
  in_progress: "WIP",
  scheduled: "Sched",
  sent_for_approval: "Sent",
  completed: "Done",
  shared: "Shared",
  approved: "OK",
  canceled: "X",
};

/** Statuses that still need team attention on the weekly fill pass. */
export const SNAPSHOT_FILL_OPEN_STATUSES: SnapshotStatus[] = [
  "not_started",
  "in_progress",
  "scheduled",
];

/**
 * Client-facing "we delivered it" states. Sent for approval counts, and so
 * do scheduled, shared, approved, and completed. Canceled does not.
 * A later revision still counts when `sent_for_approval_at` is set; pass
 * that stamp to `isSnapshotContractMet`.
 */
export const SNAPSHOT_MET_STATUSES: SnapshotStatus[] = [...SNAPSHOT_DELIVERED_STATUSES];

/** Statuses that count as finished for overdue / behind reporting. */
export const SNAPSHOT_BEHIND_DONE_STATUSES: SnapshotStatus[] = [
  ...SNAPSHOT_MET_STATUSES,
  "canceled",
];

export function isSnapshotContractMet(
  status: string,
  sentForApprovalAt?: string | null
): boolean {
  return countsAsDeliverableMet({ status, sentForApprovalAt });
}

const MET_RANK: Record<"completed" | "scheduled" | "shared" | "approved", number> = {
  completed: 1,
  scheduled: 2,
  shared: 3,
  approved: 4,
};

/**
 * If work-done / notes already say the client got the work, pick the matching
 * met-contract status. Next-steps are ignored (those are plans, not delivery).
 * Returns null when the text is empty, still in progress, or only "waiting".
 */
export function inferContractMetFromNotes(
  ...parts: Array<string | null | undefined>
): SnapshotStatus | null {
  const text = parts
    .map((p) => (p || "").trim())
    .filter(Boolean)
    .join("\n");
  if (!text) return null;

  const n = text
    .toLowerCase()
    .replace(/[—–]/g, "-")
    .replace(/\bschedled\b/g, "scheduled");

  const has = (re: RegExp) => re.test(n);
  let hit: SnapshotStatus | null = null;
  const bump = (s: keyof typeof MET_RANK) => {
    if (!hit || MET_RANK[s] > MET_RANK[hit as keyof typeof MET_RANK]) hit = s;
  };

  const waitingApproval = has(
    /\b(pending|waiting|awaiting)\s+approval\b|\bnot yet approved\b|\bsend(?:t)?(?:\s+content)?\s+for approval\b/
  );
  const approvedDelivery =
    has(/\bshare[d]?\s*(&|and)\s*approved\b/) ||
    has(/\bclient approved\b/) ||
    has(/\bapproved by (?:the )?client\b/) ||
    has(/\bgraphics approved\b/) ||
    (has(/\bapproved\b/) &&
      !has(/\b(pending|waiting|awaiting|for) approval\b/) &&
      !has(/\bsend(?:t)?(?:\s+content)?\s+for approval\b/));
  if (approvedDelivery) bump("approved");

  if (
    has(/\bshared\b/) ||
    has(/\bnot yet approved\b/) ||
    has(/\bsent to (?:the )?client\b/) ||
    has(/\bemailed to (?:the )?client\b/)
  ) {
    bump("shared");
  }

  if (has(/\bscheduled?(?:\s+out)?\b/)) bump("scheduled");

  if (
    has(/\bcompleted\b/) ||
    has(/\bdelivered\b/) ||
    has(/\bpublished\b/) ||
    has(/\bpublish\b/) ||
    has(/\bposted\b/) ||
    has(/\blaunched\b/) ||
    has(/\blaunch\b/) ||
    has(/\binstalled\b/) ||
    has(/\bwent live\b/) ||
    has(/\baudit generated\b/) ||
    (has(/\bcomplete\b/) && !has(/\bcomplete rebuild\b/))
  ) {
    bump("completed");
  }

  if (!hit) return null;
  if (
    waitingApproval &&
    hit !== "approved" &&
    hit !== "shared" &&
    hit !== "scheduled"
  ) {
    return null;
  }
  return hit;
}

/** Keep an explicit met/canceled status; otherwise lift from notes. */
export function coalesceEntryStatus(
  current: string | null | undefined,
  workDone?: string | null,
  notes?: string | null
): SnapshotStatus {
  const cur = normSnapshotStatus(current);
  if (isSnapshotContractMet(cur) || cur === "canceled") return cur;
  return inferContractMetFromNotes(workDone, notes) ?? cur;
}

const STATUS_VALUES = new Set<string>(SNAPSHOT_STATUSES.map((s) => s.value));

export function normSnapshotStatus(v: unknown): SnapshotStatus {
  return STATUS_VALUES.has(v as string) ? (v as SnapshotStatus) : "not_started";
}

export function snapshotStatusLabel(status: SnapshotStatus): string {
  return SNAPSHOT_STATUSES.find((s) => s.value === status)?.label ?? status;
}

/**
 * Client "this week's work" — rows the team actually moved on during the
 * week being viewed.
 *
 * Weekly rows are filed under that Monday. Monthly/quarterly rows are often
 * filed under the 1st of the month, so a status change this week still counts
 * when `updated_at` falls in the viewed week and the entry is for that month.
 */
export function isThisWeeksWork(
  row: {
    week_start?: string | null;
    created_at?: string | null;
    updated_at?: string | null;
    kind?: string | null;
    status: string;
    work_done?: string | null;
    next_steps?: string | null;
    notes?: string | null;
    basecamp_todo_id?: string | null;
    basecamp_todo_title?: string | null;
  },
  viewWeek: string
): boolean {
  const hasSignal =
    row.status !== "not_started" ||
    !!(row.work_done || "").trim() ||
    !!(row.next_steps || "").trim() ||
    !!(row.notes || "").trim() ||
    !!(row.basecamp_todo_id || "").trim() ||
    !!(row.basecamp_todo_title || "").trim();
  if (!hasSignal || !row.week_start) return false;

  const updated = (row.updated_at || "").slice(0, 10);
  const updatedThisWeek =
    /^\d{4}-\d{2}-\d{2}$/.test(updated) &&
    updated >= viewWeek &&
    updated < addWeeks(viewWeek, 1);

  if (row.week_start === viewWeek) {
    const created = (row.created_at || "").slice(0, 10);
    // A row that already existed before this week, then got restamped onto
    // this week's Monday, only counts when it was really touched this week.
    if (/^\d{4}-\d{2}-\d{2}$/.test(created) && created < viewWeek) {
      return updatedThisWeek;
    }
    return true;
  }

  // Monthly/quarterly progress filed under the 1st (or another day in-month)
  // but updated during the week the client is reading.
  if (updatedThisWeek && row.week_start.slice(0, 7) === viewWeek.slice(0, 7)) {
    return true;
  }

  return false;
}
