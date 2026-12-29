import { getDb } from "@/lib/db";
import { responsibleForAlert, type Responsibility } from "@/lib/personal-bell";
import { NextResponse } from "next/server";
import { can, getSession, sessionCampaignKind } from "@/lib/auth";
import { mergeActivityWithFollowups } from "@/lib/approval-followup-nudge";
import { listActivity } from "@/lib/campaigns";
import { OWNER_SLUG } from "@/lib/people";
import { filterInternalReviewFollowups } from "@/lib/review-notifications";
import { wantsInternalReviewNotifications } from "@/lib/users";

function viewerSlug(
  session: Awaited<ReturnType<typeof getSession>>,
): string | null {
  if (!session) return null;
  if (session.role === "admin" && !session.person) return OWNER_SLUG;
  return session.person;
}

export async function GET(request: Request) {
  // Campaigns readers (Carlos, Abel) need the sidebar; it is filtered to the
  // packages they are allowed to open.
  if (!(await can("page.activity")) && !(await can("page.campaigns"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const kindScope = await sessionCampaignKind();
  const slug = viewerSlug(await getSession());
  // Only scope the notification feed. Campaign access remains independent.
  const owner = slug === "kristine_turner" ? slug : undefined;
  const activity = listActivity(150, undefined, kindScope, owner);
  const includeInternal = wantsInternalReviewNotifications(slug);
  let activityRows = filterInternalReviewFollowups(
    mergeActivityWithFollowups(activity, undefined, kindScope, 150, owner),
    includeInternal,
  );
  if (new URL(request.url).searchParams.get("mine") === "1") {
    const lookup = getDb()
      .prepare(`SELECT c.internal_review_assignee,r.email_owner,r.account_manager
      FROM campaigns c LEFT JOIN rev_clients r ON r.id=c.client_id WHERE c.id=?`);
    const byId = new Map<string, Responsibility>();
    activityRows = activityRows.filter((item) => {
      if (!slug) return false;
      const c =
        byId.get(item.campaign_id) ||
        (lookup.get(item.campaign_id) as Responsibility | undefined);
      if (!c) return false;
      byId.set(item.campaign_id, c);
      return responsibleForAlert(c, slug, item.followup_kind === "internal");
    });
  }
  return NextResponse.json(
    {
      activity: activityRows,
      notifyInternalReviews: includeInternal,
      viewer: slug,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
