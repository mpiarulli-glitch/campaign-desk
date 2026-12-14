// Makes the Email Department Hub show the same monthly email count as
// Campaigns → Clients. Only the hub response changes. The board, the briefing,
// Forecast, and the weekly snapshot keep their own logic.
//
// The Clients view counts each email in a package and files it by its send
// month. A grouped account sums each member once. Archived clients are not on
// the desk, so they cannot add to the number.

import { todayYmd } from "./cadence";
import { loadCampaignMonthDesk } from "./campaign-month-desk-load";
import type { MonthDeskCard } from "./campaign-month-desk";
import { countsAsDeliverableMet } from "./deliverable-met";
import { contractPace, daysInPeriod } from "./email-launch";
import { hubDescription, type LifecycleHub } from "./lifecycle-hub";
import { currentPeriod } from "./period";

/**
 * Emails in this month that meet the deliverable rule.
 *
 * The Clients view's "next month" numerator also counts internal approval.
 * That is a scheduling rule, not a met deliverable, so a future month is
 * counted with countsAsDeliverableMet instead of that numerator.
 */
export function deskDeliveredForPeriod(card: MonthDeskCard, period: string): number {
  const folder = card.months.find((month) => month.period === period);
  if (!folder) return 0;
  if (folder.role === "next") {
    return folder.campaigns.filter((campaign) =>
      countsAsDeliverableMet({
        status: campaign.status,
        approvedChannel: campaign.approved_channel,
        sentForApprovalAt: campaign.sent_for_approval_at,
      })
    ).length;
  }
  return folder.done;
}

export function withDeskCounts(hub: LifecycleHub, now = new Date()): LifecycleHub {
  // Same scope the hub already uses: every campaign, not one person's list.
  const desk = loadCampaignMonthDesk({ role: "admin", person: null }, null, now);
  const doneById = new Map<string, number>();
  for (const card of desk.clients) {
    if (card.id) doneById.set(card.id, deskDeliveredForPeriod(card, hub.period));
  }

  const current = currentPeriod(now);
  const totalDays = daysInPeriod(hub.period);
  const dayOfMonth =
    hub.period < current
      ? totalDays
      : hub.period > current
        ? 1
        : Number(todayYmd().slice(8, 10)) || 1;

  const clients = hub.clients.map((client) => {
    if (client.quota <= 0) return client;
    const ids = [...new Set(client.memberIds?.length ? client.memberIds : [client.id])];
    if (!ids.some((id) => doneById.has(id))) return client;
    const delivered = ids.reduce((sum, id) => sum + (doneById.get(id) || 0), 0);
    const pace = contractPace(client.quota, delivered, dayOfMonth, totalDays);
    const automationTotal = client.automations.length;
    const automationRemaining =
      automationTotal - client.automations.filter((t) => t.status === "done").length;
    return {
      ...client,
      delivered,
      remaining: pace.remaining,
      pace: pace.status,
      paceLabel: pace.label,
      status: pace.status === "behind" ? ("behind" as const) : ("active" as const),
      description: hubDescription({
        quota: client.quota,
        delivered,
        remaining: pace.remaining,
        pace: pace.status,
        launchOpen: client.launch.open,
        launchTotal: client.launch.total,
        automationTotal,
        automationRemaining,
      }),
    };
  });

  return {
    ...hub,
    clients,
    counts: {
      ...hub.counts,
      behind: clients.filter((c) => c.pace === "behind").length,
      onTrack: clients.filter((c) => c.pace === "on_track").length,
      met: clients.filter((c) => c.pace === "met").length,
    },
  };
}
