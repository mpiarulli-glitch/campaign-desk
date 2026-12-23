import {
  inRange,
  REP_KPI_TARGETS,
  type Rep,
  type Call,
  type Appointment,
  type DateRange,
  type Deal,
} from "./model";
import type { WonRecord } from "./store";
import { repForCall } from "./model";
export type FunnelRate = {
  from: number | null;
  progressed: number | null;
  percent: number | null;
  reason: string | null;
};
export type RepFunnel = {
  slug: string;
  strategyMeetings: number | null;
  wins: number | null;
  rates: {
    callToDiscovery: FunnelRate;
    discoveryToStrategy: FunnelRate;
    strategyToWin: FunnelRate;
    agreementToSigned?: FunnelRate;
  };
  coverage: string[];
};
type Input = {
  rep: Rep;
  calls: Call[];
  discoveries: Appointment[];
  strategies: Appointment[];
  won: WonRecord[];
  deals: Deal[];
  range: DateRange;
  available: {
    calls: boolean;
    discoveries: boolean;
    strategies: boolean;
    wins: boolean;
  };
  now?: Date;
};
const cancelled = (a: Appointment) =>
  a.deleted === true ||
  ["cancelled", "canceled", "invalid"].includes(a.appointmentStatus);
function firstByContact(rows: { contactId?: string | null; time: string }[]) {
  const map = new Map<string, number>();
  for (const row of rows) {
    if (!row.contactId) continue;
    const time = Date.parse(row.time);
    if (!Number.isFinite(time)) continue;
    map.set(row.contactId, Math.min(map.get(row.contactId) ?? Infinity, time));
  }
  return map;
}
function progression(
  from: Map<string, number>,
  to: { contactId?: string | null; time: string }[],
  reason: string | null,
): FunnelRate {
  if (reason) return { from: null, progressed: null, percent: null, reason };
  const advanced = new Set(
    to
      .filter(
        (row) =>
          row.contactId &&
          from.has(row.contactId) &&
          Date.parse(row.time) >= from.get(row.contactId)!,
      )
      .map((row) => row.contactId),
  );
  return {
    from: from.size,
    progressed: advanced.size,
    percent: from.size ? (advanced.size / from.size) * 100 : null,
    reason: from.size ? null : "No starting contacts in this period.",
  };
}
export function buildRepFunnel({
  rep,
  calls,
  discoveries,
  strategies,
  won,
  deals,
  range,
  available,
  now = new Date(),
}: Input): RepFunnel {
  const periodCalls = calls.filter(
    (c) =>
      c.direction === "outbound" &&
      repForCall(c, [rep]) &&
      inRange(c.dateAdded, range.start, range.end),
  );
  const periodDiscoveries = discoveries.filter(
    (a) =>
      a.calendarId === rep.calendarId &&
      !cancelled(a) &&
      inRange(a.startTime, range.start, range.end),
  );
  const periodStrategies = strategies.filter(
    (a) =>
      rep.strategyCalendarIds.includes(a.calendarId) &&
      !cancelled(a) &&
      inRange(a.startTime, range.start, range.end),
  );
  // Rates compare distinct contacts with past scheduled meeting times, not attempts or unrelated totals.
  const pastDiscoveries = periodDiscoveries.filter(
    (a) => Date.parse(a.startTime) <= now.getTime(),
  );
  const pastStrategies = periodStrategies.filter(
    (a) => Date.parse(a.startTime) <= now.getTime(),
  );
  const wins = won.filter(
    (w) => w.owner === rep.userId && inRange(w.wonAt, range.start, range.end),
  );
  const callsReason =
    !available.calls || !rep.userId
      ? "Call data or owner mapping unavailable."
      : periodCalls.some((c) => !c.contactId)
        ? "Some calls have no contact link."
        : null;
  const discoveryReason =
    !available.discoveries || !rep.calendarId
      ? "Discovery calendar or data unavailable."
      : pastDiscoveries.some((a) => !a.contactId)
        ? "Some Discovery meetings have no contact link."
        : null;
  const strategyReason =
    !available.strategies || !rep.strategyCalendarIds.length
      ? "Strategy calendar or data unavailable."
      : pastStrategies.some((a) => !a.contactId)
        ? "Some Strategy meetings have no contact link."
        : null;
  const undatedWins = deals.some(
    (d) =>
      d.status === "won" &&
      d.assignedTo === rep.userId &&
      (!d.lastStatusChangeAt ||
        !Number.isFinite(Date.parse(d.lastStatusChangeAt))) &&
      !won.some((w) => w.id === d.id && Number.isFinite(Date.parse(w.wonAt))),
  );
  const winsReason =
    !available.wins || !rep.userId
      ? "Won-deal data or owner mapping unavailable."
      : undatedWins
        ? "Historical wins need original won-date backfill."
        : wins.some((w) => !w.contactId)
          ? "Some wins need their original GHL contact link."
          : null;
  const callContacts = firstByContact(
    periodCalls.map((c) => ({ contactId: c.contactId, time: c.dateAdded })),
  );
  const discoveryContacts = firstByContact(
    pastDiscoveries.map((a) => ({ contactId: a.contactId, time: a.startTime })),
  );
  const strategyContacts = firstByContact(
    pastStrategies.map((a) => ({ contactId: a.contactId, time: a.startTime })),
  );
  return {
    slug: rep.slug,
    strategyMeetings:
      available.strategies && rep.strategyCalendarIds.length
        ? periodStrategies.length
        : null,
    wins: !available.wins || !rep.userId || undatedWins ? null : wins.length,
    rates: {
      callToDiscovery: progression(
        callContacts,
        pastDiscoveries.map((a) => ({
          contactId: a.contactId,
          time: a.startTime,
        })),
        callsReason || discoveryReason,
      ),
      discoveryToStrategy: progression(
        discoveryContacts,
        pastStrategies.map((a) => ({
          contactId: a.contactId,
          time: a.startTime,
        })),
        discoveryReason || strategyReason,
      ),
      strategyToWin: progression(
        strategyContacts,
        wins.map((w) => ({ contactId: w.contactId, time: w.wonAt })),
        strategyReason || winsReason,
      ),
    },
    coverage: [
      ...new Set(
        [callsReason, discoveryReason, strategyReason, winsReason].filter(
          (x): x is string => !!x,
        ),
      ),
    ],
  };
}
const money = (v: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(v);

export function funnelCoaching({
  dials,
  monthlyDiscovery,
  weeklyDiscovery,
  monthlyProposals,
  monthlyWins,
  monthlyRevenue,
  days,
}: {
  dials: number | null;
  monthlyDiscovery: number | null;
  weeklyDiscovery?: number | null;
  monthlyProposals?: number | null;
  monthlyWins: number | null;
  monthlyRevenue?: number | null;
  days: number;
}) {
  const cues: string[] = [];
  if (
    dials === null &&
    monthlyDiscovery === null &&
    monthlyWins === null &&
    monthlyProposals == null
  )
    return ["Complete the missing source mappings to enable coaching cues."];
  const businessDays = Math.max(0, days);
  const callTarget = REP_KPI_TARGETS.dailyCalls * Math.max(1, businessDays);
  if (dials === null) cues.push("Call data unavailable.");
  else if (dials === 0) cues.push("No dial logs synced.");
  else if (businessDays === 0)
    cues.push(`${dials.toLocaleString()} calls · no elapsed business days yet.`);
  else
    cues.push(
      `${dials.toLocaleString()} / ${callTarget.toLocaleString()} calls across ${businessDays} elapsed business ${businessDays === 1 ? "day" : "days"} · ${REP_KPI_TARGETS.dailyCalls}/day.`,
    );
  if (monthlyDiscovery === null)
    cues.push("Discovery calendar not linked.");
  else
    cues.push(
      `${monthlyDiscovery.toLocaleString()} / ${REP_KPI_TARGETS.monthlyDiscoveries} Discoveries this month · at least ${REP_KPI_TARGETS.weeklyDiscoveries}/week${
        weeklyDiscovery == null
          ? ""
          : ` · ${weeklyDiscovery.toLocaleString()} this week`
      }.`,
    );
  if (monthlyProposals === null || monthlyProposals === undefined)
    cues.push(
      `Proposals: ${REP_KPI_TARGETS.monthlyProposals}/month · send within ${REP_KPI_TARGETS.proposalBusinessDays} business days of qualifying the sales conversation.`,
    );
  else
    cues.push(
      `${monthlyProposals.toLocaleString()} / ${REP_KPI_TARGETS.monthlyProposals} proposals this month · send within ${REP_KPI_TARGETS.proposalBusinessDays} business days of qualifying the sales conversation.`,
    );
  if (monthlyWins === null) cues.push("Won-deal data unavailable.");
  else
    cues.push(
      `${monthlyWins.toLocaleString()} / ${REP_KPI_TARGETS.monthlyWonDeals}–${REP_KPI_TARGETS.monthlyWonDealsStretch} closed-won deals this month${
        monthlyRevenue == null
          ? ""
          : ` · ${money(monthlyRevenue)} / ${money(REP_KPI_TARGETS.monthlyRevenueMin)} min · ${money(REP_KPI_TARGETS.monthlyRevenueTarget)} target`
      } · ${money(REP_KPI_TARGETS.minAnnualizedDeal)}+ annualized per deal.`,
    );
  return cues;
}
export function agreementCoaching(
  sent: number | null,
  signed: number | null,
) {
  if (sent === null || signed === null) return "Agreements not tracked.";
  if (sent === 0) return "No agreements sent in this period.";
  return `${signed.toLocaleString()} / ${sent.toLocaleString()} agreements signed.`;
}
export function repStatusPill({
  dials,
  monthlyDiscovery,
  monthlyWins,
  calendarLinked,
}: {
  dials: number | null;
  monthlyDiscovery: number | null;
  monthlyWins: number | null;
  calendarLinked: boolean;
  days: number;
}) {
  if (!calendarLinked) return "Link Discovery calendar";
  if (dials === null) return "Call data unavailable";
  if (dials === 0) return "No dial logs synced";
  if (
    monthlyDiscovery !== null &&
    monthlyDiscovery < REP_KPI_TARGETS.monthlyDiscoveries
  )
    return "Book Discoveries";
  if (monthlyWins !== null && monthlyWins < REP_KPI_TARGETS.monthlyWonDeals)
    return "Advance open deals";
  return "On track";
}
