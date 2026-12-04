// Makes the Lifecycle hub show the same monthly email count as Campaigns >
// Clients, so there is one number for "how many have we done this month".
//
// Only the current month is touched, only clients with a monthly target, and
// only the hub's response: the board, the briefing, Forecast and the weekly
// snapshot keep their own logic. The Clients view counts each email in a
// package and files it by its send month, which is the count the team uses.

import { todayYmd } from "./cadence";
import { loadCampaignMonthDesk } from "./campaign-month-desk-load";
import { contractPace, daysInPeriod } from "./email-launch";
import { hubDescription, type LifecycleHub } from "./lifecycle-hub";
import { currentPeriod } from "./period";

export function withDeskCounts(hub: LifecycleHub, now = new Date()): LifecycleHub {
  if (hub.period !== currentPeriod(now)) return hub;

  // Same scope the hub already uses: every campaign, not one person's list.
  const desk = loadCampaignMonthDesk({ role: "admin", person: null }, null, now);
  const doneById = new Map<string, number>();
  for (const card of desk.clients) {
    if (card.id) doneById.set(card.id, card.thisMonth.done);
  }

  const today = todayYmd();
  const dayOfMonth = Number(today.slice(8, 10)) || 1;
  const totalDays = daysInPeriod(hub.period);

  const clients = hub.clients.map((client) => {
    if (client.quota <= 0) return client;
    const ids = client.memberIds?.length ? client.memberIds : [client.id];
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
