import {
  listCampaigns,
  listCampaignsForKindScope,
  listClientAccountManagers,
} from "./campaigns";
import {
  attachClientAccountManager,
  resolvedReviewAssignee,
  campaignsVisibleToViewer,
  type CampaignListViewer,
} from "./campaign-review-queue";
import { scopeCampaignsToAccount } from "./campaign-account-scope";
import { PEOPLE, OWNER_SLUG, type CampaignKindScope } from "./people";
export type ReviewQueueItem = {
  id: string;
  title: string;
  client: string;
  href: string;
  status: string;
  category: "review" | "revision";
  overdue: boolean;
  dueOn: string | null;
  waitingDays: number;
  assignedToMe?: boolean;
};
export function reviewQueue(
  session: CampaignListViewer,
  kind: CampaignKindScope | null,
  now = new Date(),
): ReviewQueueItem[] {
  const source = kind ? listCampaignsForKindScope(kind) : listCampaigns();
  const visible = scopeCampaignsToAccount(
    campaignsVisibleToViewer(
      attachClientAccountManager(source, listClientAccountManagers()),
      session,
    ),
    session,
  );
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const viewer =
    session?.person || (session?.role === "admin" ? OWNER_SLUG : "");
  const normalize = (value: string) =>
    value
      .trim()
      .toLowerCase()
      .replace(/[. ]+/g, "_")
      .replace(/^christine_turner$/, "kristine_turner");
  const label = PEOPLE.find((person) => person.slug === viewer)?.label;
  const aliases = new Set(
    [viewer, label].filter(Boolean).map((value) => normalize(value!)),
  );
  return visible
    .filter((row) =>
      [
        "internal_review",
        "revisions_made",
        "needs_revisions_internal",
        "needs_changes",
      ].includes(row.status),
    )
    .map((row) => ({
      id: row.id,
      assignedToMe:
        ["internal_review", "revisions_made"].includes(row.status) &&
        aliases.has(normalize(resolvedReviewAssignee(row))),
      title: row.title,
      client: row.client_name || "Unassigned client",
      href: ["internal_review", "revisions_made"].includes(row.status)
        ? `/review/${row.magic_token}`
        : `/admin/campaigns/${row.id}`,
      status: row.status,
      category: ["internal_review", "revisions_made"].includes(row.status)
        ? ("review" as const)
        : ("revision" as const),
      dueOn: row.basecamp_due_on || null,
      overdue: Boolean(
        row.basecamp_due_on && row.basecamp_due_on.slice(0, 10) < today,
      ),
      waitingDays: Math.max(
        0,
        Math.floor(
          (now.getTime() -
            Date.parse(row.internal_review_sent_at || row.updated_at)) /
            86400000,
        ),
      ),
    }))
    .sort(
      (a, b) =>
        Number(b.overdue) - Number(a.overdue) ||
        b.waitingDays - a.waitingDays ||
        a.title.localeCompare(b.title),
    );
}
