import { nanoid } from "nanoid";
import {
  getDb,
  type ColorWeek,
  type ProductionCadence,
  type RevClient,
  type ScheduledSend,
} from "./db";
export { BOOKING_SLOTS } from "./scheduling-rules";

export const COLORS: Exclude<ColorWeek, "">[] = ["purple", "red", "blue", "green"];

export const COLOR_LABEL: Record<Exclude<ColorWeek, "">, string> = {
  purple: "Purple",
  red: "Red",
  blue: "Blue",
  green: "Green",
};

export const CADENCE_LABEL: Record<Exclude<ProductionCadence, "">, string> = {
  monthly: "Monthly",
  bi_monthly: "Bi-Monthly",
  quarterly: "Quarterly",
};

export const APP_TIME_ZONE =
  process.env.APP_TIME_ZONE || "America/Los_Angeles";

export function slotLabel(hhmm: string): string {
  const [h] = hhmm.split(":").map(Number);
  const period = h >= 12 ? "PM" : "AM";
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12} ${period}`;
}

// Cadence period, in months.
const CADENCE_MONTHS: Record<Exclude<ProductionCadence, "">, number> = {
  monthly: 1,
  bi_monthly: 2,
  quarterly: 3,
};

// Which week of the month each color PUBLISHES in (0-based):
// Purple = 1st week, Red = 2nd, Blue = 3rd, Green = 4th. Production happens
// the week before the publish week.
//
// "First week" is the week that contains the 1st when the month starts Monday
// or Tuesday (Tuesday still counts; the Monday may sit in the previous month).
// A Wednesday-or-later start is not a first week — wait for the next Monday.
const COLOR_WEEK_INDEX: Record<Exclude<ColorWeek, "">, number> = {
  purple: 0,
  red: 1,
  blue: 2,
  green: 3,
};

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export type CycleStatus =
  | "not_configured"
  | "inactive"
  | "not_due"
  | "due"
  // Hand-set only: the cadence engine never returns this. It says somebody was
  // asked and has not booked, which is a fact about us rather than about the
  // window, so nothing can compute it from a date. The sweep derives the same
  // state from the reach-out log; this is for outreach that happened off the
  // app, like a phone call.
  | "outreach_sent"
  | "requested"
  | "scheduled"
  | "sent";

export interface Window {
  start: string; // Monday, YYYY-MM-DD
  end: string; // Friday, YYYY-MM-DD
}

function formatDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function addDays(d: Date, n: number): Date {
  return new Date(d.getTime() + n * MS_PER_DAY);
}

// Monday that starts the first color week of the month.
// getUTCDay: 0 = Sun ... 6 = Sat.
function firstMondayOfMonth(year: number, monthIdx0: number): Date {
  const first = new Date(Date.UTC(year, monthIdx0, 1));
  const dow = first.getUTCDay();
  if (dow === 1) return first;
  // Tuesday 1st is still week one; that week's Monday is the last day of the
  // previous month.
  if (dow === 2) return addDays(first, -1);
  const add = (8 - dow) % 7; // Sun->1, Wed->5, Thu->4, Fri->3, Sat->2
  return new Date(Date.UTC(year, monthIdx0, 1 + add));
}

// The production window (Mon-Fri) for a color in a given month: the week BEFORE
// that color's publish week. Publish week = the Nth week of the month
// (Purple 1st ... Green 4th); the shoot happens the week before.
function productionWindowForMonth(
  year: number,
  monthIdx0: number,
  colorIdx: number
): Window {
  const publishMonday = addDays(firstMondayOfMonth(year, monthIdx0), colorIdx * 7);
  const prodMonday = addDays(publishMonday, -7);
  return {
    start: formatDate(prodMonday),
    end: formatDate(addDays(prodMonday, 4)),
  };
}

// Tuesday of publishing week always belongs to the contracted month,
// even when Monday is the last day of the preceding month.
export function cycleMonth(start: string) {
  return formatDate(addDays(new Date(start + "T00:00:00Z"), 8)).slice(0, 7);
}

export function anchorMonth(client: RevClient) {
  const date = client.last_production_date;
  if (!date || !client.id) return date?.slice(0, 7);
  const row = getDb().prepare(`SELECT production_cycle FROM scheduled_sends
    WHERE client_id = ? AND send_date = ? AND cancelled_at IS NULL
    AND status = 'sent' AND production_cycle LIKE '____-__'
    ORDER BY production_cycle DESC LIMIT 1`).get(client.id, date) as
    { production_cycle: string } | undefined;
  return row?.production_cycle || date.slice(0, 7);
}

export function cycleOptions(client: RevClient, today: string) {
  if (!client.color_week || !client.production_cadence) return [];
  const offset = (date: string) => Number(date.slice(0,4))*12 + Number(date.slice(5,7))-1;
  const base = offset(anchorMonth(client) || today);
  const step = CADENCE_MONTHS[client.production_cadence];
  const color = COLOR_WEEK_INDEX[client.color_week];
  return Array.from({length: 15}, (_,i) => {
    const m = offset(today) + i - 2;
    const week = productionWindowForMonth(Math.floor(m/12), m%12, color);
    return {...week, month: cycleMonth(week.start), due: (m-base)%step === 0};
  });
}

// The client's next production window: the next upcoming production week that
// falls on the cadence beat measured from their last production. Steps forward
// by the cadence interval until the window hasn't fully passed. Returns null if
// color/cadence aren't configured.
export function nextWindow(client: RevClient, today: string): Window | null {
  if (!client.color_week || !client.production_cadence) return null;
  const period = CADENCE_MONTHS[client.production_cadence];
  const colorIdx = COLOR_WEEK_INDEX[client.color_week];
  const anchored = Boolean(client.last_production_date);
  const base = anchorMonth(client) || today;
  const [by, bm] = base.split("-").map(Number); // bm is 1-12
  const baseMonthOffset = by * 12 + (bm - 1);
  // With a last production, the next window is at least one cadence step out.
  // Without one, the current month's window counts if it hasn't passed.
  const startK = anchored ? 1 : 0;
  for (let k = startK; k <= 240; k++) {
    const m = baseMonthOffset + k * period;
    const w = productionWindowForMonth(Math.floor(m / 12), m % 12, colorIdx);
    if (w.end >= today) return w; // YYYY-MM-DD compares lexically
  }
  return null;
}

// The production window a given date falls inside, for a given color week, or
// null if the date isn't in one. Used when logging a production that was booked
// outside the app, so it lands on the same cadence beat a client booking would.
//
// A window can start in the month before the one it belongs to (purple
// publishes in the first week, so it shoots the week prior; a Tuesday 1st
// also puts that first week's Monday in the previous month), which is why
// this checks the neighbouring months rather than just the date's own month.
export function productionWindowForDate(
  colorWeek: ColorWeek,
  date: string
): Window | null {
  if (!colorWeek) return null;
  const colorIdx = COLOR_WEEK_INDEX[colorWeek];
  const [y, m] = date.split("-").map(Number);
  const monthOffset = y * 12 + (m - 1);
  for (const delta of [-1, 0, 1]) {
    const target = monthOffset + delta;
    const w = productionWindowForMonth(
      Math.floor(target / 12),
      target % 12,
      colorIdx
    );
    if (date >= w.start && date <= w.end) return w;
  }
  return null;
}

function daysBetweenYmd(start: string, end: string): number {
  const [sy, sm, sd] = start.split("-").map(Number);
  const [ey, em, ed] = end.split("-").map(Number);
  return Math.round((Date.UTC(ey, em - 1, ed) - Date.UTC(sy, sm - 1, sd)) / MS_PER_DAY);
}

// How early a logged shoot can still belong to the next cadence window.
// Farther out stays unlinked so a backfill is not filed under whatever window
// happens to be coming up.
export const EARLY_CADENCE_DAYS = 14;

/**
 * The next cadence window, when `date` falls in the 14 days before it and not
 * inside a production week.
 *
 * A date that already sits in this color's week is left to
 * `productionWindowForDate`. A date further than 14 days out, or before a
 * window that has already ended, is not counted here.
 */
export function cadenceWindowBookedEarly(
  client: RevClient,
  date: string,
  today: string,
  withinDays = EARLY_CADENCE_DAYS
): Window | null {
  if (!client.color_week || !client.production_cadence) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{4}-\d{2}-\d{2}$/.test(today)) return null;
  if (productionWindowForDate(client.color_week, date)) return null;
  const reference = date > today ? date : today;
  const upcoming = nextWindow(client, reference);
  if (!upcoming || upcoming.end < today || date >= upcoming.start) return null;
  const gap = daysBetweenYmd(date, upcoming.start);
  if (gap < 1 || gap > withinDays) return null;
  return upcoming;
}

export function isBlackout(date: string, client: RevClient): boolean {
  if (client.contract_start && date < client.contract_start) return true;
  if (client.contract_end && date > client.contract_end) return true;
  try {
    const blackouts: string[] = JSON.parse(client.blackout_dates || "[]");
    return blackouts.includes(date);
  } catch {
    return false;
  }
}

// The existing send (if any) that fulfills a given cadence window.
//
// A row linked to this window by cadence_window_start is the normal case and
// is preferred when another row also falls in range. An out-of-cycle
// production is stored with that column null so it does not move the cadence
// anchor, but if its date falls on a day of this window it is still the shoot
// for that week. Leaving those out made the reminder sweep email clients who
// had already booked (Pipe It Right on 2026-09-30, Top Notch Auto on 2026-10-08).
//
// A shoot dated from EARLY_CADENCE_DAYS before the window through the window's
// Friday counts too, whether it was filed under a different window or left
// unfiled. The early half reuses cadenceWindowBookedEarly, so a date that
// belongs to some other upcoming window is not borrowed. A row that is still
// the only booking for its own window is left there while that window has not
// ended. Cancelled rows never count. Email-calendar rows share the table, so
// anything that is not already linked to this exact window still has to be an
// untitled production.
export function findSendForWindow(
  clientId: string,
  windowStart: string,
  today = todayYmd()
): ScheduledSend | null {
  const windowEnd = formatDate(addDays(new Date(`${windowStart}T00:00:00.000Z`), 4));
  const db = getDb();
  const exact =
    (db
      .prepare(
        // Cancelled rows are excluded on purpose: cancelling a production has
        // to hand the window back, otherwise the client stays "booked" forever
        // and never shows as needing one again.
        // Prefer the cadence-linked row when both exist.
        `SELECT * FROM scheduled_sends
         WHERE client_id = ? AND cancelled_at IS NULL
           AND (
             cadence_window_start = ?
             OR (
               production_cycle IS NULL AND cadence_window_start IS NULL
               AND asset_type = ''
               AND title LIKE '%production%'
               AND send_date >= ? AND send_date <= ?
             )
           )
         ORDER BY CASE WHEN cadence_window_start IS NOT NULL THEN 0 ELSE 1 END,
                  created_at DESC
         LIMIT 1`
      )
      .get(clientId, windowStart, windowStart, windowEnd) as ScheduledSend | undefined) ||
    null;
  if (exact) return exact;

  const earlyStart = formatDate(
    addDays(new Date(`${windowStart}T00:00:00.000Z`), -EARLY_CADENCE_DAYS)
  );
  const candidates = db
    .prepare(
      `SELECT * FROM scheduled_sends
       WHERE client_id = ? AND cancelled_at IS NULL
         AND asset_type = ''
         AND title LIKE '%production%'
         AND send_date >= ? AND send_date <= ?
         AND production_cycle IS NULL
         AND (cadence_window_start IS NULL OR cadence_window_start != ?)
       ORDER BY CASE WHEN cadence_window_start IS NOT NULL THEN 0 ELSE 1 END,
                created_at DESC`
    )
    .all(clientId, earlyStart, windowEnd, windowStart) as ScheduledSend[];
  if (!candidates.length) return null;

  const client = db
    .prepare(`SELECT * FROM rev_clients WHERE id = ?`)
    .get(clientId) as RevClient | undefined;
  for (const send of candidates) {
    if (!sendCoversWindow(client, send, windowStart, windowEnd, today)) continue;
    if (stillOnlyCoverageOfOpenWindow(send, today)) continue;
    return send;
  }
  return null;
}

function sendCoversWindow(
  client: RevClient | undefined,
  send: ScheduledSend,
  windowStart: string,
  windowEnd: string,
  today: string
): boolean {
  if (send.send_date >= windowStart && send.send_date <= windowEnd) return true;
  if (!client) return false;
  return cadenceWindowBookedEarly(client, send.send_date, today)?.start === windowStart;
}

// True when this row is the only non-cancelled booking filed on its own
// window, and that window has not ended yet. It still has a job there, so it
// must not also satisfy a later window.
function stillOnlyCoverageOfOpenWindow(send: ScheduledSend, today: string): boolean {
  const filed = (send.cadence_window_start || "").trim();
  if (!filed || !send.client_id || !/^\d{4}-\d{2}-\d{2}$/.test(filed)) return false;
  const filedEnd = formatDate(addDays(new Date(`${filed}T00:00:00.000Z`), 4));
  if (filedEnd < today) return false;
  const others = getDb()
    .prepare(
      `SELECT COUNT(*) AS n FROM scheduled_sends
       WHERE client_id = ? AND id != ? AND cancelled_at IS NULL
         AND (
           cadence_window_start = ?
           OR (
             cadence_window_start IS NULL
             AND asset_type = ''
             AND title LIKE '%production%'
             AND send_date >= ? AND send_date <= ?
           )
         )`
    )
    .get(send.client_id, send.id, filed, filed, filedEnd) as { n: number };
  return others.n === 0;
}

export function computeCycleStatus(
  client: RevClient,
  window: Window | null,
  today: string
): CycleStatus {
  if (!client.active) return "inactive";
  if (!window) return "not_configured";
  const existing = findSendForWindow(client.id, window.start, today);
  if (existing) {
    if (existing.status === "sent") return "sent";
    if (existing.status === "scheduled" || existing.status === "planned")
      return "scheduled";
    return "requested";
  }
  return today >= window.start ? "due" : "not_due";
}

export const CYCLE_STATUSES: CycleStatus[] = [
  "not_configured",
  "inactive",
  "not_due",
  "due",
  "outreach_sent",
  "requested",
  "scheduled",
  "sent",
];

export function isCycleStatus(value: string): value is CycleStatus {
  return (CYCLE_STATUSES as string[]).includes(value);
}

// Statuses that mean this client is handled for the window in front of them.
//
// These are the ones that describe an outcome rather than a waiting state: they
// asked, it is on the calendar, or it happened. Chasing someone who has already
// requested a production is the exact nag worth preventing, so a hand-set status
// from this list stops the sweep the same way a real booking does.
//
// "due", "not_due" and "outreach_sent" are deliberately absent. All three mean
// the client still has to book, so pinning any of them has to leave the
// outreach running. "outreach_sent" especially: it records that we asked, and
// asking once is not a reason to stop asking.
export const HANDLED_STATUSES: CycleStatus[] = [
  "requested",
  "scheduled",
  "sent",
  "inactive",
];

export function statusMeansHandled(value: string): boolean {
  return isCycleStatus(value) && HANDLED_STATUSES.includes(value);
}

// The status to show for a client: their hand-set one if they have it,
// otherwise the real one off the cadence engine.
export function effectiveCycleStatus(
  client: RevClient,
  window: Window | null,
  today: string
): { status: CycleStatus; real: CycleStatus; overridden: boolean } {
  const real = computeCycleStatus(client, window, today);
  const pinned = (client.status_override || "").trim();
  if (pinned && isCycleStatus(pinned)) {
    return { status: pinned, real, overridden: true };
  }
  return { status: real, real, overridden: false };
}

// Advance a client's last_production_date once a cadence-linked send is
// marked sent, so the next window is computed from what actually happened.
export function advanceLastProduction(clientId: string, sendDate: string): void {
  const db = getDb();
  const client = db
    .prepare(`SELECT last_production_date FROM rev_clients WHERE id = ?`)
    .get(clientId) as { last_production_date: string | null } | undefined;
  if (!client) return;
  if (client.last_production_date && client.last_production_date >= sendDate) return;
  db.prepare(
    `UPDATE rev_clients SET last_production_date = ?, updated_at = ? WHERE id = ?`
  ).run(sendDate, new Date().toISOString(), clientId);
}

export function getOrCreateScheduleToken(clientId: string): string | null {
  const db = getDb();
  const row = db
    .prepare(`SELECT schedule_token FROM rev_clients WHERE id = ?`)
    .get(clientId) as { schedule_token: string | null } | undefined;
  if (!row) return null;
  if (row.schedule_token) return row.schedule_token;
  const token = nanoid(24);
  db.prepare(`UPDATE rev_clients SET schedule_token = ? WHERE id = ?`).run(
    token,
    clientId
  );
  return token;
}

export function rotateScheduleToken(clientId: string): string | null {
  const db = getDb();
  const exists = db.prepare(`SELECT id FROM rev_clients WHERE id = ?`).get(clientId);
  if (!exists) return null;
  const token = nanoid(24);
  db.prepare(`UPDATE rev_clients SET schedule_token = ? WHERE id = ?`).run(
    token,
    clientId
  );
  return token;
}

export function getClientByScheduleToken(token: string): RevClient | null {
  return (
    (getDb()
      .prepare(
        `SELECT * FROM rev_clients
         WHERE schedule_token = ? AND production_enrolled = 1
           AND archived_at IS NULL`
      )
      .get(token) as RevClient | undefined) || null
  );
}

export function todayYmd(): string {
  return appDateTime().date;
}

// Calendar date and 24-hour time in the business timezone. Using format parts
// avoids UTC rolling the scheduler into tomorrow during the Pacific evening.
export function appDateTime(now = new Date()): {
  date: string;
  time: string;
} {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: APP_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value || "";
  return {
    date: `${part("year")}-${part("month")}-${part("day")}`,
    time: `${part("hour")}:${part("minute")}`,
  };
}
