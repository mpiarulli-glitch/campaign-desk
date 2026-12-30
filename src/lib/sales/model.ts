export const REP_KPI_TARGETS = {
  dailyCalls: 50,
  weeklyDiscoveries: 5,
  monthlyDiscoveries: 20,
  monthlyProposals: 9,
  proposalBusinessDays: 3,
  monthlyWonDeals: 2,
  monthlyWonDealsStretch: 3,
  minAnnualizedDeal: 60_000,
  monthlyRevenueMin: 120_000,
  monthlyRevenueTarget: 180_000,
};
export const COMPANY_ANNUAL_REVENUE_TARGET = 10_000_000;
export const COMPANY_MONTHLY_REVENUE_TARGET =
  COMPANY_ANNUAL_REVENUE_TARGET / 12;
export const SALES_AUTO_REFRESH_MS = 300_000;
export const SALES_CACHE_TTL_MS = 300_000;
export const MONTH_LABELS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;
export const LOCATION_ID = "0GKlxMiOTyF1FJ3vPBfo";
export const TIME_ZONE = "America/Los_Angeles";
export const ROSTER = [
  {
    slug: "luis",
    strategyCalendarIds: ["X2dYzb2WJca1k7I2butJ"],
    name: "Luis Gomez",
    role: "Head of Sales",
    calendarId: "zZI1RmGfXrEG4sQLETVg",
    phone: "+19514946332",
    quota: REP_KPI_TARGETS.monthlyRevenueMin,
  },
  {
    slug: "jaycob",
    strategyCalendarIds: ["f84Y0DDFsOgFL2HO6g2j"],
    name: "Jaycob Forrest",
    role: "Sales",
    calendarId: "5EXxu6vanrFv2ewh4fjY",
    phone: "+19514984346",
    quota: REP_KPI_TARGETS.monthlyRevenueMin,
  },
  {
    slug: "lauren",
    strategyCalendarIds: ["vPFCpxRpjm8HhdZSDrOZ"],
    name: "Lauren York",
    role: "Sales",
    calendarId: "EspGLZF719P7K7FzVh8P",
    phone: "+19515958759",
    quota: REP_KPI_TARGETS.monthlyRevenueMin,
  },
  {
    slug: "jason",
    strategyCalendarIds: ["Ed8t7uV62ucKt38QIR39", "vo3vs7nvp9wLL5z7A9of"],
    name: "Jason Lucaci",
    role: "Sales",
    calendarId: "iRIMEt75Mh6YZjEjh5I1",
    phone: "+19514195746",
    quota: REP_KPI_TARGETS.monthlyRevenueMin,
  },
  {
    slug: "chris",
    strategyCalendarIds: ["U4SNaK9wX1JN902fnyOF"],
    name: "Chris Evans",
    role: "Sales",
    calendarId: "",
    phone: "+19513836492",
    quota: REP_KPI_TARGETS.monthlyRevenueMin,
  },
];
export type Rep = (typeof ROSTER)[number] & { userId: string | null };
export type Deal = {
  id: string;
  name: string;
  assignedTo?: string;
  contactId: string;
  pipelineId: string;
  pipelineStageId: string;
  monetaryValue: number;
  status: string;
  lastStatusChangeAt?: string;
  lastStageChangeAt?: string;
  createdAt?: string;
  customFields?: {
    id?: string;
    name?: string;
    key?: string;
    fieldKey?: string;
    field_key?: string;
    fieldValue?: unknown;
    field_value?: unknown;
    value?: unknown;
    fieldValueNumber?: number;
    fieldValueString?: string;
  }[];
};
// GHL opportunity custom field holding the contract length in months.
export const CONTRACT_LENGTH_FIELD_NAME = "Contract Length";
export function normalizeContractFieldName(name: string) {
  return name.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}
export function isContractLengthFieldName(name?: string | null) {
  if (!name) return false;
  const normalized = normalizeContractFieldName(name);
  return (
    normalized === "contractlength" || normalized.endsWith("contractlength")
  );
}
export function parseContractMonths(raw: unknown) {
  if (raw === null || raw === undefined || raw === "") return null;
  const months =
    typeof raw === "number"
      ? raw
      : Number(String(raw).trim().match(/-?\d+(?:\.\d+)?/)?.[0] ?? "");
  return Number.isFinite(months) && months > 0 && months <= 120 ? months : null;
}
export function contractMonths(deal: Deal, fieldId: string | null) {
  const fields = deal.customFields || [];
  const match =
    (fieldId ? fields.find((c) => c.id === fieldId) : undefined) ||
    fields.find((c) =>
      [c.name, c.key, c.fieldKey, c.field_key].some((name) =>
        isContractLengthFieldName(name),
      ),
    );
  if (!match) return null;
  return parseContractMonths(
    match.fieldValueNumber ??
      match.fieldValue ??
      match.field_value ??
      match.value ??
      match.fieldValueString,
  );
}
// Full contract value: opportunity value times contract length. Deals with no
// Contract Length count at their opportunity value and are flagged as missing.
export const fullContractValue = (value: number, months?: number | null) =>
  months ? value * months : value;
export type MonthProgress = {
  month: number;
  label: (typeof MONTH_LABELS)[number];
  wonValue: number;
  wonContractValue: number;
  wonCount: number;
};
export type YearToDate = {
  year: number;
  start: string;
  end: string;
  wonValue: number;
  wonContractValue: number;
  wonCount: number;
  missingContract: number;
  months: MonthProgress[];
};
export function monthBounds(year: number, month: number) {
  const start = midnight(`${year}-${String(month).padStart(2, "0")}-01`);
  const end =
    month === 12
      ? midnight(`${year + 1}-01-01`)
      : midnight(`${year}-${String(month + 1).padStart(2, "0")}-01`);
  return { start, end };
}
// Won deals of every owner credited from Jan 1 (Pacific) of the current year.
export function yearToDate(
  won: { value: number; wonAt: string; contractMonths?: number | null }[],
  now = new Date(),
): YearToDate {
  const year = Number(pacificDay(now).slice(0, 4));
  const start = midnight(`${year}-01-01`),
    end = midnight(`${year + 1}-01-01`);
  const wins = won.filter((w) => inRange(w.wonAt, start, end));
  const months = MONTH_LABELS.map((label, index) => {
    const month = index + 1;
    const bounds = monthBounds(year, month);
    const monthWins = wins.filter((w) => inRange(w.wonAt, bounds.start, bounds.end));
    return {
      month,
      label,
      wonValue: monthWins.reduce((s, w) => s + w.value, 0),
      wonContractValue: monthWins.reduce(
        (s, w) => s + fullContractValue(w.value, w.contractMonths),
        0,
      ),
      wonCount: monthWins.length,
    };
  });
  return {
    year,
    start,
    end,
    wonValue: wins.reduce((s, w) => s + w.value, 0),
    wonContractValue: wins.reduce(
      (s, w) => s + fullContractValue(w.value, w.contractMonths),
      0,
    ),
    wonCount: wins.length,
    missingContract: wins.filter((w) => !w.contractMonths).length,
    months,
  };
}
export type Call = {
  id: string;
  contactId?: string;
  dateAdded: string;
  userId?: string;
  direction: string;
  from?: string;
  status?: string;
  messageType?: string;
  type?: number;
  meta?: { call?: { status?: string; from?: string; duration?: number } };
};
export type Appointment = {
  id: string;
  calendarId: string;
  assignedUserId?: string;
  title: string;
  startTime: string;
  appointmentStatus: string;
  deleted?: boolean;
  contactId?: string;
};
export type Task = {
  id: string;
  title: string;
  dueDate: string;
  assignedTo?: string;
  completed: boolean;
  contactId: string;
};
export type Metrics = {
  dials: number;
  answers: number;
  booked: number | null;
  shows: number | null;
  elapsedMeetings: number | null;
  openValue: number;
  openCount: number;
  wonValue: number;
  wonContractValue: number;
  wonMissingContract: number;
  wonCount: number;
  monthlyWon: number;
  monthlyWonContractValue: number;
  monthlyWonCount: number;
  monthlyBooked: number | null;
  weeklyBooked: number | null;
  monthlyProposals: number | null;
  agreementsSent: number | null;
  agreementsSigned: number | null;
  agreementSignRate: number | null;
};
export type SalesRow = { rep: Rep; current: Metrics; previous: Metrics };
export type Pipeline = {
  id: string;
  name: string;
  stages: { id: string; name: string; position: number }[];
};
export type SalesData = {
  syncedAt: string;
  rateLimited?: boolean;
  delayedSources?:string[];
  staleCallsAt?: string;
  delayedCallHistoryAt?: string;
  observedCalls?: {
    incomplete: boolean;
    byRep: Record<string, {dials: number; answers: number}>;
  };
  range: DateRange;
  rows: SalesRow[];
  pipelines: Pipeline[];
  deals: Deal[];
  appointments: Appointment[];
  tasks: Task[];
  daily: { day: string; rep: string; dials: number; answers: number }[];
  errors: { source: string; message: string }[];
  available: {
    calls: boolean;
    opportunities: boolean;
    appointments: boolean;
    tasks: boolean;
  };
  warnings: string[];
  contractLengthField: boolean;
  // Company progress toward the $10M goal. Resets every January 1, Pacific.
  yearToDate: YearToDate | null;
  funnel?: import("./funnel").RepFunnel[];
  agreementSource: "documents" | "pipeline" | "unavailable";
};
export type DateRange = {
  start: string;
  end: string;
  previousStart: string;
  previousEnd: string;
  monthStart: string;
  monthEnd: string;
  days: string[];
};
export const pacificDay = (date: Date) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
export function shiftDay(day: string, n: number) {
  return new Date(Date.parse(day + "T12:00:00Z") + n * 86400000)
    .toISOString()
    .slice(0, 10);
}
export function midnight(day: string) {
  const target = Date.parse(day + "T00:00:00Z");
  let guess = target;
  for (let i = 0; i < 3; i++) {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: TIME_ZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(guess));
    const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
    guess +=
      target -
      Date.parse(
        `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`,
      );
  }
  return new Date(guess).toISOString();
}
export function dateRange(
  preset: string,
  from?: string | null,
  to?: string | null,
  now = new Date(),
): DateRange {
  const today = pacificDay(now);
  let start = today,
    last = today;
  if (preset === "Yesterday") start = last = shiftDay(today, -1);
  else if (preset === "This Week") {
    const weekday = new Date(today + "T12:00:00Z").getUTCDay();
    start = shiftDay(today, -((weekday + 6) % 7));
  } else if (preset === "This Month") start = today.slice(0, 7) + "-01";
  else if (preset === "Last 30 Days") start = shiftDay(today, -29);
  else if (preset === "Custom") {
    if (
      !from ||
      !to ||
      ![from, to].every(
        (x) =>
          /^\d{4}-\d{2}-\d{2}$/.test(x) &&
          !isNaN(Date.parse(x)) &&
          new Date(x).toISOString().slice(0, 10) === x,
      )
    )
      throw new Error("Choose valid start and end dates.");
    start = from;
    last = to;
  } else if (preset !== "Today") throw new Error("Unknown date range.");
  const count =
    Math.round((Date.parse(last) - Date.parse(start)) / 86400000) + 1;
  if (count < 1 || count > 93 || last > today)
    throw new Error("Choose a past or current date range of up to 93 days.");
  const month = today.slice(0, 7) + "-01";
  return {
    start: midnight(start),
    end: midnight(shiftDay(last, 1)),
    previousStart: midnight(shiftDay(start, -count)),
    previousEnd: midnight(start),
    monthStart: midnight(month),
    monthEnd: midnight(shiftDay(today, 1)),
    days: Array.from({ length: count }, (_, i) => shiftDay(start, i)),
  };
}
export const inRange = (date: string | undefined, start: string, end: string) =>
  !!date &&
  Date.parse(date) >= Date.parse(start) &&
  Date.parse(date) < Date.parse(end);
export function isWeekday(day: string) {
  const weekday = new Date(day + "T12:00:00Z").getUTCDay();
  return weekday !== 0 && weekday !== 6;
}
export function weekStartDay(day: string) {
  const weekday = new Date(day + "T12:00:00Z").getUTCDay();
  return shiftDay(day, -((weekday + 6) % 7));
}
// Count weekdays that have already started in Pacific time. Future days and
// weekends do not inflate call-goal pacing.
export function elapsedBusinessDays(days: string[], now = new Date()) {
  const today = pacificDay(now);
  return days.filter((day) => day <= today && isWeekday(day)).length;
}
export function sumDiscovery(
  metrics: Pick<Metrics, "booked" | "shows" | "elapsedMeetings">[],
) {
  const mapped = metrics.filter((m) => m.booked !== null);
  if (!mapped.length)
    return {
      booked: null as number | null,
      shows: null as number | null,
      elapsedMeetings: null as number | null,
    };
  return {
    booked: mapped.reduce((s, m) => s + (m.booked || 0), 0),
    shows: mapped.reduce((s, m) => s + (m.shows || 0), 0),
    elapsedMeetings: mapped.reduce((s, m) => s + (m.elapsedMeetings || 0), 0),
  };
}
export function answered(call: Call) {
  return ["answered", "completed", "connected"].includes(
    call.meta?.call?.status || call.status || "",
  );
}
export function csvCell(value: string | number | null) {
  let s = String(value ?? "");
  if (/^[=+@\-\t\r]/.test(s)) s = "'" + s;
  return '"' + s.replaceAll('"', '""') + '"';
}

export function repForCall(call: Call, reps: Rep[]) {
  return reps.find(
    (r) =>
      (r.userId && r.userId === call.userId) ||
      (!call.userId &&
        call.from?.replace(/\D/g, "") === r.phone.replace(/\D/g, "")),
  );
}
