// Shared, side-effect-free production booking rules. Keeping these separate
// lets the browser and API enforce the same constraints and makes them easy to
// exercise without opening the database.

// Four-hour productions start on the hour and must finish by 5:30 PM.
export const BOOKING_SLOTS = [
  "09:00",
  "10:00",
  "11:00",
  "12:00",
  "13:00",
];

export function slotHasPassed(
  date: string,
  time: string,
  currentDate: string,
  currentTime: string
): boolean {
  return date < currentDate || (date === currentDate && time <= currentTime);
}

export function durationAllowsStart(
  duration: "half" | "full",
  time: string
): boolean {
  return duration === "half"
    ? BOOKING_SLOTS.includes(time)
    : time === "09:00";
}

// A calendar date that exists, not merely one shaped like a date.
//
// Shape plus the window bounds is not enough. The window check compares strings,
// so for a window that spans two months "2026-09-31" sorts between "2026-09-28"
// and "2026-10-02" and passes both tests. Purple windows always span two months,
// because purple publishes in the first week and shoots the week before, so
// this reached real accounts. A stored date of 2026-09-31 then rolls to 1 October
// wherever it is formatted, silently moving a shoot by a day.
export function isRealDate(ymd: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return false;
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export const WEEKDAY_ONLY_ERROR =
  "We shoot on weekdays. Pick a Monday through Friday.";

// Stored shoot dates are America/Los_Angeles calendar days, not instants.
// Weekday comes from those year/month/day parts. Parsing the string as UTC
// midnight and then formatting it in Los Angeles rolls Saturday back to
// Friday evening, which would let a weekend booking through.
export function isWeekdayYmd(ymd: string): boolean {
  if (!isRealDate(ymd)) return false;
  const [y, m, d] = ymd.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return dow >= 1 && dow <= 5;
}

export function calendarDateInTimeZone(
  now: Date,
  timeZone = "America/Los_Angeles"
): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value || "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function addDaysYmd(ymd: string, n: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

// The next Monday–Friday in America/Los_Angeles.
// Monday keeps this week. Tuesday through Sunday use the upcoming Monday.
// A Friday evening in Pacific time is still Friday here, so the window is
// the following Monday–Friday and never a Saturday produced by toISOString.
export function nextMondayFriday(
  now = new Date(),
  timeZone = "America/Los_Angeles"
): { start: string; end: string } {
  const today = calendarDateInTimeZone(now, timeZone);
  const [y, m, d] = today.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const untilMonday = dow === 0 ? 1 : dow === 6 ? 2 : dow === 1 ? 0 : 8 - dow;
  const start = addDaysYmd(today, untilMonday);
  return { start, end: addDaysYmd(start, 4) };
}
