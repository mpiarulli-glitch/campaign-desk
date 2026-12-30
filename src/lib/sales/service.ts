import {
  countsFromDocuments,
  countsFromPipeline,
  unavailableAgreements,
  type AgreementCounts,
  type AgreementDocument,
  type AgreementSource,
} from "./agreements";
import { buildRepFunnel } from "./funnel";
import { salesPipelines, salesOpenDeals } from "./pipelines";
import { callHistory } from "./call-history";
import { salesConnectionStatus } from "./connection";
import { IncompleteExport, SalesGhlClient } from "./client";
import {
  ROSTER,
  CONTRACT_LENGTH_FIELD_NAME,
  answered,
  contractMonths,
  fullContractValue,
  yearToDate,
  repForCall,
  inRange,
  midnight,
  pacificDay,
  shiftDay,
  weekStartDay,
  SALES_CACHE_TTL_MS,
  type Appointment,
  type Call,
  type DateRange,
  type Deal,
  type Metrics,
  type Rep,
  type SalesData,
  type Task,
} from "./model";
import {
  recordWon,
  wonRecords,
  attachWonContact,
  setWonContractMonths,
  setWonValue,
  type WonRecord,
} from "./store";
// Only completed exports enter this bounded, process-local cache. Recompute
// rep metrics from the verified rows instead of reusing another rep's totals.
const verifiedCalls = new Map<string, { at: number; calls: Call[] }>();
export async function callsWithFallback(
  key: string,
  fetchCalls: () => Promise<Call[]>,
  range?: DateRange,
  hasDelayedHistory?: () => boolean,
) {
  const at = Date.now();
  try {
    const calls = await fetchCalls();
    if (hasDelayedHistory?.()) return { calls, staleCallsAt: undefined };
    verifiedCalls.delete(key);
    if (verifiedCalls.size >= 8)
      verifiedCalls.delete(verifiedCalls.keys().next().value!);
    verifiedCalls.set(key, { at, calls });
    return { calls, staleCallsAt: undefined };
  } catch (error) {
    // Preserve fresh current totals when only comparison history is missing.
    if(range && error instanceof IncompleteExport && !error.gaps.some(g =>
      Date.parse(g.start)<Date.parse(range.end) && Date.parse(g.end)>=Date.parse(range.start))) throw error;
    const prior = verifiedCalls.get(key);
    const status = (error as { status?: number })?.status;
    if (
      !prior ||
      Date.now() - prior.at >= 86400000 ||
      status === 401 ||
      status === 403
    )
      throw error;
    return {
      calls: prior.calls,
      staleCallsAt: new Date(prior.at).toISOString(),
    };
  }
}

const cache = new Map<string, { expires: number; data: SalesData }>();
const pending = new Map<string, Promise<SalesData>>();
export function salesConfig() {
  const config = JSON.parse(process.env.GHL_SALES_REPS_JSON || "{}") as Record<
    string,
    {
      userId?: string;
      calendarId?: string;
      quota?: number;
      strategyCalendarIds?: string[];
    }
  >;
  for (const [key, v] of Object.entries(config)) {
    if (
      !ROSTER.some((r) => r.slug === key) ||
      !v ||
      (v.strategyCalendarIds !== undefined &&
        (!Array.isArray(v.strategyCalendarIds) ||
          v.strategyCalendarIds.length > 20 ||
          v.strategyCalendarIds.some(
            (id) =>
              typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(id),
          ))) ||
      (v.quota !== undefined && (!Number.isFinite(v.quota) || v.quota <= 0))
    )
      throw new Error("Invalid GHL_SALES_REPS_JSON configuration.");
  }
  return config;
}
export { repForCall } from "./model";
export function repForAppointment(a: Appointment, reps: Rep[]) {
  return reps.find((r) => r.calendarId && r.calendarId === a.calendarId);
}
export function monthlyMeetingEnd(start: string) {
  const day = pacificDay(new Date(start));
  const next = new Date(day + "T12:00:00Z");
  next.setUTCMonth(next.getUTCMonth() + 1);
  return midnight(next.toISOString().slice(0, 10));
}
export function metrics(
  rep: Rep,
  calls: Call[],
  appointments: Appointment[],
  deals: Deal[],
  won: WonRecord[],
  start: string,
  end: string,
  range: DateRange,
  now = new Date(),
  agreements: AgreementCounts = {
    sent: null,
    signed: null,
    signRate: null,
  },
  monthlyAgreements: AgreementCounts = {
    sent: null,
    signed: null,
    signRate: null,
  },
): Metrics {
  const c = calls.filter(
    (c) =>
      c.direction === "outbound" &&
      repForCall(c, [rep]) &&
      inRange(c.dateAdded, start, end),
  );
  const a = appointments.filter(
    (a) =>
      rep.calendarId &&
      a.calendarId === rep.calendarId &&
      !a.deleted &&
      inRange(a.startTime, start, end) &&
      !["cancelled", "canceled", "invalid"].includes(a.appointmentStatus),
  );
  const elapsed = a.filter(
    (a) =>
      Date.parse(a.startTime) < now.getTime() &&
      ["showed", "noshow"].includes(a.appointmentStatus),
  );
  const open = deals.filter(
    (d) => d.assignedTo === rep.userId && d.status === "open",
  );
  const wins = won.filter(
    (d) => d.owner === rep.userId && inRange(d.wonAt, start, end),
  );
  return {
    dials: c.length,
    answers: c.filter(answered).length,
    booked: rep.calendarId ? a.length : null,
    shows: rep.calendarId
      ? elapsed.filter((a) => a.appointmentStatus === "showed").length
      : null,
    elapsedMeetings: rep.calendarId ? elapsed.length : null,
    openValue: open.reduce((s, d) => s + Number(d.monetaryValue || 0), 0),
    openCount: open.length,
    wonValue: wins.reduce((s, d) => s + d.value, 0),
    wonContractValue: wins.reduce(
      (s, d) => s + fullContractValue(d.value, d.contractMonths),
      0,
    ),
    wonMissingContract: wins.filter((d) => !d.contractMonths).length,
    wonCount: wins.length,
    monthlyWonCount: won.filter(
      (d) =>
        d.owner === rep.userId &&
        inRange(d.wonAt, range.monthStart, range.monthEnd),
    ).length,
    monthlyBooked: rep.calendarId
      ? appointments.filter(
          (a) =>
            a.calendarId === rep.calendarId &&
            !a.deleted &&
            inRange(
              a.startTime,
              range.monthStart,
              monthlyMeetingEnd(range.monthStart),
            ) &&
            !["cancelled", "canceled", "invalid"].includes(a.appointmentStatus),
        ).length
      : null,
    weeklyBooked: rep.calendarId
      ? appointments.filter((a) => {
          const weekStart = midnight(weekStartDay(pacificDay(now)));
          const weekEnd = midnight(shiftDay(weekStartDay(pacificDay(now)), 7));
          return (
            a.calendarId === rep.calendarId &&
            !a.deleted &&
            inRange(a.startTime, weekStart, weekEnd) &&
            !["cancelled", "canceled", "invalid"].includes(a.appointmentStatus)
          );
        }).length
      : null,
    monthlyProposals: monthlyAgreements.sent,
    monthlyWon: won
      .filter(
        (d) =>
          d.owner === rep.userId &&
          inRange(d.wonAt, range.monthStart, range.monthEnd),
      )
      .reduce((s, d) => s + d.value, 0),
    monthlyWonContractValue: won
      .filter(
        (d) =>
          d.owner === rep.userId &&
          inRange(d.wonAt, range.monthStart, range.monthEnd),
      )
      .reduce((s, d) => s + fullContractValue(d.value, d.contractMonths), 0),
    agreementsSent: agreements.sent,
    agreementsSigned: agreements.signed,
    agreementSignRate: agreements.signRate,
  };
}
// Only the two headline cards may show observed counts. Keep incomplete
// exports out of the verified cache, rep metrics, deltas and downloads.
export function observedCallCounts(error: IncompleteExport, range: DateRange, reps: Rep[]) {
  const incomplete = error.gaps.some(g => Date.parse(g.start) < Date.parse(range.end) &&
    Date.parse(g.end) >= Date.parse(range.start));
  const byRep = Object.fromEntries(reps.map(rep => {
    const records = error.records.filter(c => c.direction === "outbound" &&
      inRange(c.dateAdded, range.start, range.end) && repForCall(c, [rep]));
    return [rep.slug, {dials: records.length, answers: records.filter(answered).length}];
  }));
  return { incomplete, byRep };
}

export async function salesDashboard(
  range: DateRange,
  force = false,
): Promise<SalesData> {
  const key = JSON.stringify(range);
  const hit = cache.get(key);
  if (pending.has(key)) return pending.get(key)!;
  if (!force && hit && hit.expires > Date.now()) return hit.data;
  const promise = load(range);
  pending.set(key, promise);
  try {
    const data = await promise;
    if(hit && !hit.data.errors.length && !hit.data.staleCallsAt &&
       Date.now()-Date.parse(hit.data.syncedAt)<1800000 && data.errors.length &&
       hit.data.available.appointments && (hit.data.available.calls || hit.data.observedCalls) &&
       data.errors.every(e=>/rate limiting|GHL 5\d\d|fetch failed|network|timed? ?out/i.test(e.message)) &&
       !data.errors.some(e=>/401|403|access denied|unauthorized/i.test(e.message))){
       const snapshot={...hit.data,rateLimited:data.errors.some(e=>/rate limiting/i.test(e.message)),delayedSources:data.errors.map(e=>e.source)};
       cache.set(key,{expires:Date.now()+60000,data:snapshot});
       return snapshot;
    }
    if (cache.size >= 16) cache.delete(cache.keys().next().value!);
    cache.set(key, { expires: Date.now() + SALES_CACHE_TTL_MS, data });
    return data;
  } finally {
    pending.delete(key);
  }
}
async function load(range: DateRange): Promise<SalesData> {
  const client = new SalesGhlClient();
  const errors: SalesData["errors"] = [];
  const warnings: string[] = [];
  async function source<T>(name: string, fn: () => Promise<T>, fallback: T) {
    try {
      return await fn();
    } catch (e) {
      errors.push({
        source: name,
        message: e instanceof Error ? e.message : "Unable to sync source.",
      });
      return fallback;
    }
  }
  const config = salesConfig();
  const users = await source("users", () => client.users(), []);
  const reps: Rep[] = ROSTER.map((r) => {
    const matches = users.filter(
      (u) =>
        (u.name || `${u.firstName || ""} ${u.lastName || ""}`)
          .trim()
          .toLowerCase() === r.name.toLowerCase(),
    );
    const override = config[r.slug] || {};
    const userId =
      override.userId || (matches.length === 1 ? matches[0].id : null);
    if (!userId)
      warnings.push(`${r.name}: map a GHL user ID before attributing results.`);
    return { ...r, ...override, userId };
  });
  const weekStart = midnight(weekStartDay(pacificDay(new Date())));
  const since = [range.previousStart, range.monthStart, weekStart].sort()[0];
  const upcomingEnd = midnight(shiftDay(pacificDay(new Date()), 4));
  const meetingMonthEnd = monthlyMeetingEnd(range.monthStart);
  const calendarEnd = [range.end, upcomingEnd, meetingMonthEnd].sort().at(-1)!;
  let documents: AgreementDocument[] | null = null;
  let documentsScopeMissing = false;
  let delayedCallHistoryAt: string | undefined;
  let observedCalls: SalesData["observedCalls"];
  const [deals, pipelines, callResult, appointments, strategyAppointments] =
    await Promise.all([
      source("opportunities", () => client.opportunities(), []),
      source("pipelines", () => client.pipelines(), []),
      source(
        "calls",
        () =>
          callsWithFallback(
            JSON.stringify([range, since, reps.map((r) => [r.slug, r.userId])]),
            async () => {
              const history = callHistory(salesConnectionStatus().updatedAt ?? "environment");
              const rows = await client.calls(since, history);
              delayedCallHistoryAt = history.delayedAt;
              return rows;
            },
            range,
            () => !!delayedCallHistoryAt,
          ).catch(error => {
            if (error instanceof IncompleteExport) observedCalls = observedCallCounts(error, range, reps);
            throw error;
          }),
        { calls: [] as Call[], staleCallsAt: undefined },
      ),
      source(
        "appointments",
        async () => {
          const out: Appointment[] = [];
          for (const r of reps.filter((r) => r.calendarId)) {
            // GHL bounds calendar queries; read weekly windows and deduplicate boundary events.
            for (
              let day = pacificDay(
                new Date([range.previousStart, range.monthStart].sort()[0]),
              );
              midnight(day) < calendarEnd;
              day = shiftDay(day, 7)
            ) {
              out.push(
                ...(await client.appointments(
                  midnight(day),
                  [midnight(shiftDay(day, 7)), calendarEnd].sort()[0],
                  r.calendarId,
                )),
              );
            }
          }
          return [...new Map(out.map((a) => [a.id, a])).values()];
        },
        [],
      ),
      source(
        "strategy appointments",
        async () => {
          const out: Appointment[] = [];
          for (const calendarId of [
            ...new Set(reps.flatMap((r) => r.strategyCalendarIds)),
          ]) {
            for (
              let day = pacificDay(new Date(range.start));
              midnight(day) < range.end;
              day = shiftDay(day, 7)
            ) {
              out.push(
                ...(await client.appointments(
                  midnight(day),
                  [midnight(shiftDay(day, 7)), range.end].sort()[0],
                  calendarId,
                )),
              );
            }
          }
          return [...new Map(out.map((a) => [a.id, a])).values()];
        },
        [],
      ),
    ]);
  const { calls, staleCallsAt } = callResult;
  try {
    documents = await client.documents(range.previousStart, range.end);
  } catch (e) {
    const status = (e as { status?: number }).status;
    documentsScopeMissing = status === 401 || status === 403;
    documents = null;
  }
  const scopedOpenDeals = salesOpenDeals(deals);
  let contractFieldId: string | null = null;
  try {
    contractFieldId = await client.contractLengthFieldId(
      CONTRACT_LENGTH_FIELD_NAME,
    );
  } catch {
    warnings.push(
      `Full contract value needs the GHL "${CONTRACT_LENGTH_FIELD_NAME}" field. Set GHL_CONTRACT_LENGTH_FIELD_ID or grant locations/customFields.readonly.`,
    );
  }
  let won: WonRecord[] = [];
  await source(
    "won ledger",
    async () => {
      for (const d of deals.filter((d) => d.status === "won")) {
        if (
          d.assignedTo &&
          d.lastStatusChangeAt &&
          Number.isFinite(Date.parse(d.lastStatusChangeAt))
        )
          recordWon({
            id: d.id,
            owner: d.assignedTo,
            value: Number(d.monetaryValue || 0),
            wonAt: d.lastStatusChangeAt,
            contactId: d.contactId,
            contractMonths: contractMonths(d, contractFieldId),
          });
        else
          warnings.push(
            `Won opportunity ${d.id} needs original owner/won date; excluded from revenue.`,
          );
      }
      won = wonRecords();
      const liveValues = new Map(
        deals.map((d) => [d.id, Number(d.monetaryValue || 0)]),
      );
      for (const record of won) {
        if (!liveValues.has(record.id)) continue;
        const value = liveValues.get(record.id)!;
        if (value !== record.value) {
          setWonValue(record.id, value);
          record.value = value;
        }
      }
      const months = new Map(
        deals.map((d) => [d.id, contractMonths(d, contractFieldId)]),
      );
      for (const record of won) {
        const m = months.get(record.id);
        if (m && m !== record.contractMonths) {
          setWonContractMonths(record.id, m);
          record.contractMonths = m;
        }
      }
      const contacts = new Map(deals.map((d) => [d.id, d.contactId]));
      for (const record of won) {
        const contactId = contacts.get(record.id);
        if (!record.contactId && contactId) {
          attachWonContact(record.id, contactId);
          record.contactId = contactId;
        }
      }
      return true;
    },
    false,
  );
  const unassignedCalls = calls.filter(
    (c) => c.direction === "outbound" && !repForCall(c, reps),
  ).length;
  if (unassignedCalls)
    warnings.push(
      `${unassignedCalls} outbound calls have no roster match and are excluded.`,
    );
  if (!reps.find((r) => r.slug === "chris")?.calendarId)
    warnings.push(
      "Chris: configure a Discovery calendar to include meeting metrics.",
    );
  warnings.push(
    "Won owner and won date are retained from the first observed win or authenticated workflow event. Monetary value follows the current GHL opportunity amount on each sync. Backfill wins moved before this integration was enabled.",
  );
  let agreementSource: AgreementSource = "unavailable";
  let currentAgreements: Map<string, AgreementCounts> =
    unavailableAgreements(reps);
  let previousAgreements: Map<string, AgreementCounts> =
    unavailableAgreements(reps);
  let monthlyAgreements: Map<string, AgreementCounts> =
    unavailableAgreements(reps);
  if (documents && documents.length) {
    agreementSource = "documents";
    currentAgreements = countsFromDocuments(
      documents,
      reps,
      range.start,
      range.end,
    );
    previousAgreements = countsFromDocuments(
      documents,
      reps,
      range.previousStart,
      range.previousEnd,
    );
    monthlyAgreements = countsFromDocuments(
      documents,
      reps,
      range.monthStart,
      range.monthEnd,
    );
    warnings.push(
      "Agreements Sent uses GHL Documents & Contracts for the selected period.",
    );
  } else {
    const currentPipe = countsFromPipeline(
      deals,
      pipelines,
      reps,
      range.start,
      range.end,
    );
    const previousPipe = countsFromPipeline(
      deals,
      pipelines,
      reps,
      range.previousStart,
      range.previousEnd,
    );
    const monthlyPipe = countsFromPipeline(
      deals,
      pipelines,
      reps,
      range.monthStart,
      range.monthEnd,
    );
    if (currentPipe.configured) {
      agreementSource = "pipeline";
      currentAgreements = currentPipe.counts;
      previousAgreements = previousPipe.counts;
      monthlyAgreements = monthlyPipe.counts;
      warnings.push(
        documentsScopeMissing
          ? "Agreements Sent is using pipeline stages because the GHL token is missing documents_contracts/list.readonly."
          : "Agreements Sent is using pipeline stages named Agreement Sent, Contract Sent, or Proposal Sent. Enable documents_contracts/list.readonly for document-level sign tracking.",
      );
    } else {
      warnings.push(
        documentsScopeMissing
          ? "Agreements Sent is not tracked. Grant documents_contracts/list.readonly or map Agreement Sent / Contract Sent / Proposal Sent pipeline stages."
          : "Agreements Sent is not tracked. No GHL documents were returned and no Agreement Sent, Contract Sent, or Proposal Sent stages were found. Set GHL_AGREEMENT_STAGES_JSON to map stages.",
      );
    }
  }
  const available = {
    calls: !errors.some((e) => e.source === "calls"),
    opportunities: !errors.some((e) =>
      ["opportunities", "won ledger"].includes(e.source),
    ),
    appointments: !errors.some((e) => e.source === "appointments"),
    tasks: false, // Follow-ups sync independently through /api/sales/tasks.
  };
  return {
    contractLengthField: Boolean(contractFieldId),
    yearToDate: available.opportunities ? yearToDate(won) : null,
    agreementSource,
    funnel: reps.map((rep) => {
      const funnel = buildRepFunnel({
        rep,
        calls,
        discoveries: appointments,
        strategies: strategyAppointments,
        won,
        deals,
        range,
        available: {
          calls: available.calls,
          discoveries: available.appointments,
          strategies: !errors.some((e) => e.source === "strategy appointments"),
          wins: available.opportunities,
        },
      });
      const agreements = currentAgreements.get(rep.slug);
      funnel.rates.agreementToSigned = {
        from: agreements?.sent ?? null,
        progressed: agreements?.signed ?? null,
        percent: agreements?.signRate ?? null,
        reason:
          agreements?.sent === null
            ? "Agreement source is not configured."
            : agreements?.sent === 0
              ? "No agreements sent in this period."
              : null,
      };
      return funnel;
    }),
    syncedAt: new Date().toISOString(),
    staleCallsAt,
    delayedCallHistoryAt,
    observedCalls,
    range,
    rows: reps.map((rep) => ({
      rep,
      current: metrics(
        rep,
        calls,
        appointments,
        scopedOpenDeals,
        won,
        range.start,
        range.end,
        range,
        new Date(),
        currentAgreements.get(rep.slug),
        monthlyAgreements.get(rep.slug),
      ),
      previous: metrics(
        rep,
        calls,
        appointments,
        scopedOpenDeals,
        won,
        range.previousStart,
        range.previousEnd,
        range,
        new Date(),
        previousAgreements.get(rep.slug),
        monthlyAgreements.get(rep.slug),
      ),
    })),
    deals: scopedOpenDeals,
    pipelines: salesPipelines(pipelines),
    appointments: appointments.filter(
      (a) =>
        !a.deleted &&
        a.appointmentStatus === "confirmed" &&
        Date.parse(a.startTime) >= Date.now() &&
        Date.parse(a.startTime) < Date.parse(upcomingEnd) &&
        repForAppointment(a, reps),
    ),
    tasks: [],
    daily: range.days.flatMap((day) =>
      reps.map((rep) => {
        const c = calls.filter(
          (c) =>
            c.direction === "outbound" &&
            repForCall(c, reps)?.slug === rep.slug &&
            pacificDay(new Date(c.dateAdded)) === day,
        );
        return {
          day,
          rep: rep.slug,
          dials: c.length,
          answers: c.filter(answered).length,
        };
      }),
    ),
    available,
    errors,
    warnings: [...new Set(warnings)],
  };
}
export function invalidateSalesCache() {
  taskCache = null;
  cache.clear();
  verifiedCalls.clear();
}

let taskCache: { tasks: Task[]; syncedAt: string; expires: number } | null =
  null;
let taskPending: Promise<{ tasks: Task[]; syncedAt: string }> | null = null;
export async function salesTaskQueue(force = false) {
  if (taskPending) return taskPending;
  if (!force && taskCache && taskCache.expires > Date.now())
    return { tasks: taskCache.tasks, syncedAt: taskCache.syncedAt };
  taskPending = (async () => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () =>
          reject(
            new Error(
              "Follow-up task sync timed out. Refresh to try again.",
            ),
          ),
        28_000,
      );
    });
    const client = new SalesGhlClient();
    const work = Promise.all([client.users(), client.tasks()]);
    work.catch(() => undefined);
    try {
      const [users, tasks] = await Promise.race([work, timeout]);
      return await finishTaskQueue(users, tasks);
    } finally {
      if (timer) clearTimeout(timer);
    }
  })();
  try {
    return await taskPending;
  } finally {
    taskPending = null;
  }
}
async function finishTaskQueue(
  users: {
    id: string;
    name?: string;
    firstName?: string;
    lastName?: string;
  }[],
  tasks: Task[],
) {
    const config = salesConfig();
    const owners = ROSTER.map((r) => {
      const exact = users.filter(
        (u) =>
          (u.name || `${u.firstName || ""} ${u.lastName || ""}`)
            .trim()
            .toLowerCase() === r.name.toLowerCase(),
      );
      return (
        config[r.slug]?.userId || (exact.length === 1 ? exact[0].id : null)
      );
    }).filter(Boolean);
    const result = {
      tasks: tasks.filter(
        (t) => !t.completed && owners.includes(t.assignedTo || ""),
      ),
      syncedAt: new Date().toISOString(),
    };
    taskCache = { ...result, expires: Date.now() + SALES_CACHE_TTL_MS };
    return result;
}
