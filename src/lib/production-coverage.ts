import {
  anchorMonth,
  cycleOptions,
  EARLY_CADENCE_DAYS,
  findSendForWindow,
  statusMeansHandled,
  type Window,
} from "./cadence";
import { getDb, type RevClient } from "./db";
import { handMadeClientShootCovering } from "./production-schedule-sync";
import { reachoutsForWindow } from "./reachouts";

export const LEAD_DAYS = 21;
function shift(date: string, days: number) {
  return new Date(Date.parse(date) + days * 86400000)
    .toISOString()
    .slice(0, 10);
}

// A late, unassigned shoot is ambiguous. Hold outreach without assigning it
// to a cycle. Stop at the next early-booking boundary to avoid double credit.
export async function coverage(client: RevClient, week: Window, today: string) {
  const send = findSendForWindow(client.id, week.start, today);
  if (send)
    return {
      state:
        send.status === "requested"
          ? "Pending confirmation"
          : send.status === "sent"
            ? "Completed"
            : "Booked",
      source: "app",
      date: send.send_date,
    };
  const start = shift(week.start, -EARLY_CADENCE_DAYS);
  const next = cycleOptions(client, today).find(
    (w) => w.due && w.start > week.start,
  );
  const cutoff = shift(week.end, 14);
  const boundary = next && shift(next.start, -EARLY_CADENCE_DAYS - 1);
  const end = boundary && boundary < cutoff ? boundary : cutoff;
  const late = getDb()
    .prepare(
      `SELECT send_date FROM scheduled_sends WHERE client_id=? AND cancelled_at IS NULL
 AND asset_type='' AND title LIKE '%production%' AND production_cycle IS NULL AND cadence_window_start IS NULL
 AND send_date > ? AND send_date <= ? LIMIT 1`,
    )
    .get(client.id, week.end, end) as { send_date: string } | undefined;
  if (late)
    return {
      state: "Check late shoot",
      source: "review",
      date: late.send_date,
    };
  const bc = await handMadeClientShootCovering({
    clientName: client.name,
    start,
    end: week.end,
  });
  if (!bc.ok) return { state: "Basecamp unavailable", source: "offline" };
  if (bc.found) return { state: "Booked in Basecamp", source: "basecamp" };
  if (end > week.end) {
    const later = await handMadeClientShootCovering({
      clientName: client.name,
      start: shift(week.end, 1),
      end,
    });
    if (!later.ok) return { state: "Basecamp unavailable", source: "offline" };
    if (later.found)
      return { state: "Check late Basecamp shoot", source: "review" };
  }
  return null;
}

export async function tracker(
  client: RevClient,
  window: Window | null,
  today: string,
) {
  const options = cycleOptions(client, today);
  const cycles = [];
  const completedMonth = anchorMonth(client);
  let outstanding = "";
  let warning = false;
  let basecampBooked = false;
  let reason = !client.active
    ? "Inactive"
    : !client.production_enrolled
      ? "Removed"
      : client.outreach_paused
        ? "Manually paused"
        : statusMeansHandled(client.status_override || "")
          ? "Manual status · " + client.status_override
          : !window
            ? "Set a cadence and colour week"
            : "";
  for (const week of options.filter(
    (w, i) => i === 2 || i === 3 || w.start === window?.start,
  )) {
    const current = week.start === window?.start;
    const match =
      completedMonth === week.month
        ? {
            state: "Completed",
            source: "history",
            date: client.last_production_date,
          }
        : week.due
          ? await coverage(client, week, today)
          : null;
    const offline = match?.source === "offline";
    const booked = match && !offline;
    const asked = reachoutsForWindow(client.id, week.start).count;
    const opens = shift(week.start, -LEAD_DAYS);
    const state = booked
      ? match.state
      : !week.due
        ? "Not due"
        : asked
          ? "Outreach sent"
          : today < opens
            ? "Not due yet"
            : "Awaiting booking";
    if (
      week.month === today.slice(0, 7) &&
      week.due &&
      !booked &&
      today >= opens
    ) {
      outstanding = week.start;
    }
    if (match?.source === "review") warning = true;
    cycles.push({ ...week, state, date: match?.date });
    if (current && match?.source === "basecamp") basecampBooked = true;
    if (current && !reason) {
      warning ||=
        offline ||
        match?.source === "review" ||
        !!(booked && client.status_override === "outreach_sent");
      reason = booked
        ? "Outreach held · " + state
        : today < opens
          ? "Outreach opens " + opens
          : "Eligible for outreach";
      reason =
        new Date(week.month + "-01T00:00Z").toLocaleString("en-US", {
          month: "short",
          year: "numeric",
          timeZone: "UTC",
        }) +
        " · " +
        reason;
      if (offline) reason += " · Basecamp unavailable";
    }
  }
  return {
    cycles,
    outstanding,
    basecampBooked,
    options: options.filter((w) => w.due),
    warning,
    reason,
  };
}
