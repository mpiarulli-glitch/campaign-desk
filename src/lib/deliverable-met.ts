/**
 * One rule for "this counts as a deliverable met."
 *
 * A campaign counts once it has been sent to the client for approval — the
 * approval request was sent, or the status moved to awaiting client approval —
 * and it keeps counting through later statuses (approved, scheduled, sent,
 * live, completed). Sent back for revisions after that still counts. Draft
 * and internal review do not. Cancelled or deleted work does not.
 *
 * The period the deliverable belongs to is decided elsewhere. This only
 * answers whether the work counts inside that period.
 *
 * Campaigns store the moment on `basecamp_approval_sent_at`. Weekly snapshot
 * rows store it on `sent_for_approval_at`. Both are set the first time
 * approval is requested and are not cleared by a later revision.
 */

export const CAMPAIGN_DELIVERED_STATUSES = [
  "in_review",
  "needs_changes",
  "approved",
  "scheduled",
  "sent",
  "live",
  "completed",
] as const;

/** Snapshot rows that meet the contract on status alone. */
export const SNAPSHOT_DELIVERED_STATUSES = [
  "scheduled",
  "completed",
  "shared",
  "approved",
  "sent_for_approval",
] as const;

const CAMPAIGN_DELIVERED = new Set<string>(CAMPAIGN_DELIVERED_STATUSES);
const SNAPSHOT_DELIVERED = new Set<string>(SNAPSHOT_DELIVERED_STATUSES);

export type DeliverableMetInput = {
  status?: string | null;
  /** Distinguishes a client's approval from an internal one. */
  approvedChannel?: string | null;
  /**
   * When client approval was first requested. Set means the work already
   * left our hands, even if the status has since moved back for revisions.
   */
  sentForApprovalAt?: string | null;
  /** Archived, deleted, or otherwise withdrawn. */
  cancelled?: boolean;
};

function clean(value: string | null | undefined): string {
  return (value || "").trim();
}

export function countsAsDeliverableMet(input: DeliverableMetInput): boolean {
  if (input.cancelled) return false;
  const status = clean(input.status);
  if (status === "canceled" || status === "cancelled") return false;
  if (clean(input.sentForApprovalAt)) return true;
  if (status === "approved" && clean(input.approvedChannel) === "internal") return false;
  return CAMPAIGN_DELIVERED.has(status) || SNAPSHOT_DELIVERED.has(status);
}

/**
 * SQL for campaign rows that count. Archived rows are the caller's filter.
 * `alias` is the campaigns table name or alias.
 */
export function campaignCountsAsDeliveredSql(alias = "c"): {
  clause: string;
  params: string[];
} {
  const statuses = [...CAMPAIGN_DELIVERED_STATUSES];
  const clause = `(
    (
      ${alias}.status IN (${statuses.map(() => "?").join(", ")})
      AND NOT (${alias}.status = 'approved' AND ifnull(${alias}.approved_channel, '') = 'internal')
    )
    OR (
      ifnull(${alias}.basecamp_approval_sent_at, '') != ''
      AND ${alias}.status NOT IN ('canceled', 'cancelled')
    )
  )`;
  return { clause, params: statuses };
}

/**
 * SQL for a snapshot entry that meets the contract. Statuses are a fixed
 * list, not user input. `alias` is the snapshot_entries table name or alias.
 */
export function snapshotEntryDeliveredSql(alias = "e"): string {
  const list = SNAPSHOT_DELIVERED_STATUSES.map((status) => `'${status}'`).join(", ");
  return `(
    ${alias}.status IN (${list})
    OR (
      ifnull(${alias}.sent_for_approval_at, '') != ''
      AND ${alias}.status NOT IN ('canceled', 'cancelled')
    )
  )`;
}

type SqlExec = { exec(sql: string): void };

/**
 * Fill a missing campaign approval stamp from rows that already reached the
 * client. Runs from migrate(), not the startup CREATE TABLE block.
 */
export function backfillDeliverableMetStamps(database: SqlExec): void {
  database.exec(`
    UPDATE campaigns
    SET basecamp_approval_sent_at = COALESCE(
      NULLIF(approved_at, ''),
      NULLIF(updated_at, ''),
      created_at
    )
    WHERE IFNULL(basecamp_approval_sent_at, '') = ''
      AND (
        (
          status IN ('in_review', 'needs_changes', 'approved', 'scheduled', 'sent', 'live', 'completed')
          AND NOT (status = 'approved' AND IFNULL(approved_channel, '') = 'internal')
        )
        OR IFNULL(basecamp_card_id, '') != ''
      )
  `);
}

/** Fill a missing snapshot stamp from rows already marked sent or further along. */
export function backfillSnapshotSentForApproval(database: SqlExec): void {
  database.exec(`
    UPDATE snapshot_entries
    SET sent_for_approval_at = COALESCE(NULLIF(updated_at, ''), created_at)
    WHERE IFNULL(sent_for_approval_at, '') = ''
      AND status IN ('sent_for_approval', 'scheduled', 'completed', 'shared', 'approved')
  `);
}
