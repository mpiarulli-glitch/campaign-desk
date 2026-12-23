import test from "node:test";
import assert from "node:assert/strict";
import { buildRepFunnel, funnelCoaching } from "../src/lib/sales/funnel";
import {
  dateRange,
  ROSTER,
  type Rep,
  type Appointment,
  type Call,
  type Deal,
} from "../src/lib/sales/model";
import type { WonRecord } from "../src/lib/sales/store";
const rep: Rep = { ...ROSTER[0], userId: "luis" };
const range = dateRange("Today", null, null, new Date("2026-12-19T21:00:00Z"));
const available = {
  calls: true,
  discoveries: true,
  strategies: true,
  wins: true,
};
const time = (hour: string) => `2026-12-19T${hour}:00Z`;
const call = (contactId: string, hour: string): Call => ({
  id: contactId + hour,
  contactId,
  userId: "luis",
  direction: "outbound",
  dateAdded: time(hour),
});
const appointment = (
  contactId: string,
  hour: string,
  strategy = false,
): Appointment => ({
  id: contactId + hour,
  contactId,
  calendarId: strategy ? rep.strategyCalendarIds[0] : rep.calendarId,
  title: "Meeting",
  appointmentStatus: "confirmed",
  startTime: time(hour),
});
const win = (
  id: string,
  contactId: string | undefined,
  hour: string,
): WonRecord => ({
  id,
  contactId,
  owner: "luis",
  value: 120000,
  wonAt: time(hour),
});
const base = {
  rep,
  calls: [] as Call[],
  discoveries: [] as Appointment[],
  strategies: [] as Appointment[],
  won: [] as WonRecord[],
  deals: [] as Deal[],
  range,
  available,
  now: new Date("2026-12-19T21:00:00Z"),
};
test("funnel progression matches distinct contacts in chronological order, not stage totals", () => {
  const result = buildRepFunnel({
    ...base,
    calls: [call("a", "17:00"), call("a", "17:30"), call("b", "17:00")],
    discoveries: [
      appointment("a", "18:00"),
      appointment("b", "16:00"),
      appointment("c", "18:00"),
    ],
    strategies: [
      appointment("a", "19:00", true),
      appointment("a", "19:30", true),
      appointment("c", "17:00", true),
    ],
    won: [
      win("one", "a", "20:00"),
      win("two", "a", "20:30"),
      win("three", "c", "16:00"),
    ],
  });
  assert.equal(result.rates.callToDiscovery.from, 2);
  assert.equal(result.rates.callToDiscovery.progressed, 1);
  assert.equal(result.rates.callToDiscovery.percent, 50);
  assert.equal(result.rates.discoveryToStrategy.from, 3);
  assert.equal(result.rates.discoveryToStrategy.progressed, 1);
  assert.equal(result.rates.strategyToWin.from, 2);
  assert.equal(result.rates.strategyToWin.progressed, 1);
  assert.equal(result.rates.strategyToWin.percent, 50);
  assert.equal(result.strategyMeetings, 3);
  assert.equal(result.wins, 3);
});
test("future meetings count as scheduled activity but cannot inflate progression rates", () => {
  const future = appointment("future", "22:00", true);
  const cancelled = {
    ...appointment("cancelled", "19:00", true),
    appointmentStatus: "cancelled",
  };
  const result = buildRepFunnel({
    ...base,
    strategies: [
      future,
      cancelled,
      { ...appointment("deleted", "18:00", true), deleted: true },
    ],
  });
  assert.equal(result.strategyMeetings, 1);
  assert.equal(result.rates.strategyToWin.from, 0);
  assert.equal(result.rates.strategyToWin.percent, null);
});
test("missing contact links and calendar mappings produce unavailable rates rather than fake zero conversion", () => {
  const missing = { ...call("a", "17:00"), contactId: undefined };
  assert.equal(
    buildRepFunnel({ ...base, calls: [missing] }).rates.callToDiscovery.percent,
    null,
  );
  const unmapped = buildRepFunnel({
    ...base,
    rep: { ...rep, calendarId: "", strategyCalendarIds: [] },
  });
  assert.equal(unmapped.strategyMeetings, null);
  assert.match(unmapped.rates.discoveryToStrategy.reason!, /calendar/);
  const badWin = buildRepFunnel({
    ...base,
    strategies: [appointment("a", "19:00", true)],
    won: [win("one", undefined, "20:00")],
  });
  assert.equal(badWin.rates.strategyToWin.percent, null);
  assert.equal(badWin.wins, 1);
});
test("historical wins without dates block funnel win totals until a verified ledger backfill exists", () => {
  const deal: Deal = {
    id: "one",
    name: "Client",
    assignedTo: "luis",
    pipelineId: "sales",
    pipelineStageId: "won",
    contactId: "a",
    monetaryValue: 120000,
    status: "won",
  };
  assert.equal(buildRepFunnel({ ...base, deals: [deal] }).wins, null);
  assert.equal(
    buildRepFunnel({ ...base, deals: [deal], won: [win("one", "a", "20:00")] })
      .wins,
    1,
  );
});
test("coaching cues use the actual rep targets and never declare missing data complete", () => {
  assert.match(
    funnelCoaching({
      dials: null,
      monthlyDiscovery: null,
      monthlyWins: null,
      days: 1,
    })[0],
    /missing/,
  );
  const cues = funnelCoaching({
    dials: 15,
    monthlyDiscovery: 11,
    weeklyDiscovery: 3,
    monthlyProposals: 4,
    monthlyWins: 1,
    monthlyRevenue: 60000,
    days: 1,
  });
  assert.match(cues[0], /15 \/ 50 calls/);
  assert.match(cues[1], /11 \/ 20 Discoveries/);
  assert.match(cues[1], /5\/week/);
  assert.match(cues[2], /4 \/ 9 proposals/);
  assert.match(cues[2], /3 business days/);
  assert.match(cues[3], /1 \/ 2–3 closed-won/);
  assert.match(cues[3], /\$120,000 min/);
  assert.match(cues[3], /\$180,000 target/);
  assert.match(
    funnelCoaching({
      dials: 0,
      monthlyDiscovery: 0,
      monthlyWins: 0,
      days: 14,
    })[0],
    /No dial logs synced/,
  );
});
