import { getDb } from "./db";
import { getSession } from "./auth";
import type { CampaignListViewer } from "./campaign-review-queue";

export const ASSIGNED_CAMPAIGN_ACCOUNT = "kristine_turner";
export function assignedCampaignViewer(
  session: CampaignListViewer,
): string | null {
  return session?.person === ASSIGNED_CAMPAIGN_ACCOUNT ? session.person : null;
}
export function assignedCampaignIds(slug: string): Set<string> {
  // No actor, browser filter, or owner's account is used as an identity fallback.
  const rows = getDb()
    .prepare(
      `SELECT c.id FROM campaigns c
    LEFT JOIN rev_clients client ON client.id = c.client_id
    WHERE client.email_owner = ? OR
      replace(lower(trim(IFNULL(c.internal_review_assignee, ''))), ' ', '_') IN (?, 'kristine_turner', 'christine_turner')`,
    )
    .all(slug, slug) as { id: string }[];
  return new Set(rows.map((row) => row.id));
}
export function scopeCampaignsToAccount<T extends { id: string }>(
  rows: T[],
  session: CampaignListViewer,
): T[] {
  const slug = assignedCampaignViewer(session);
  if (!slug) return rows;
  const ids = assignedCampaignIds(slug);
  return rows.filter((row) => ids.has(row.id));
}
export function assignedClientIds(slug: string): Set<string> {
  const campaigns = assignedCampaignIds(slug);
  const rows = getDb()
    .prepare("SELECT id, email_owner FROM rev_clients")
    .all() as { id: string; email_owner: string }[];
  const ids = new Set(
    rows.filter((row) => row.email_owner === slug).map((row) => row.id),
  );
  const linked = getDb()
    .prepare("SELECT id, client_id FROM campaigns WHERE client_id IS NOT NULL")
    .all() as { id: string; client_id: string }[];
  for (const row of linked) if (campaigns.has(row.id)) ids.add(row.client_id);
  return ids;
}
export async function campaignAccountAllowed(
  id: string,
  publicReviewRequest?: Request,
): Promise<boolean> {
  // Public magic links remain available to invited external reviewers.
  if (publicReviewRequest && !publicReviewRequest.headers.get("cookie"))
    return true;
  const slug = assignedCampaignViewer(await getSession());
  return !slug || assignedCampaignIds(slug).has(id);
}

/** Restricted editors can create/move campaigns only within their own client accounts. */
export async function campaignClientWriteAllowed(clientId: string | null): Promise<boolean> {
  const slug = assignedCampaignViewer(await getSession());
  if (!slug) return true;
  if (!clientId) return false;
  const client = getDb().prepare("SELECT email_owner FROM rev_clients WHERE id = ?").get(clientId) as { email_owner: string } | undefined;
  return client?.email_owner === slug;
}
