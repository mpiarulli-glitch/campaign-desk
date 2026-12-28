import test from "node:test";
import assert from "node:assert/strict";
import {
  dateRange,
  midnight,
  inRange,
  answered,
  csvCell,
  ROSTER,
  elapsedBusinessDays,
  sumDiscovery,
  type Rep,
  type Call,
  type Deal,
} from "../src/lib/sales/model";
import { metrics, repForCall } from "../src/lib/sales/service";
import { SalesGhlClient } from "../src/lib/sales/client";
const rep: Rep = { ...ROSTER[0], userId: "user-luis" };
test("Pacific midnight follows DST, including 23 and 25 hour days", () => {
  assert.equal(midnight("2026-03-08"), "2026-03-08T08:00:00.000Z");
  assert.equal(midnight("2026-03-09"), "2026-03-09T07:00:00.000Z");
  assert.equal(
    Date.parse(midnight("2026-11-02")) - Date.parse(midnight("2026-11-01")),
    25 * 3600000,
  );
});
test("Today is Pacific, custom is inclusive by calendar day, invalid dates fail", () => {
  const r = dateRange("Today", null, null, new Date("2026-12-20T02:00:00Z"));
  assert.deepEqual(r.days, ["2026-12-19"]);
  assert.equal(r.previousEnd, r.start);
  assert.equal(inRange(r.end, r.start, r.end), false);
  assert.throws(() => dateRange("Custom", "2026-02-30", "2026-03-01"));
  assert.throws(() => dateRange("Custom", "2026-01-01", "2026-12-01"));
});
test("Attribution prefers user IDs and uses phone only for missing IDs", () => {
  const c: Call = {
    id: "1",
    dateAdded: "2026-12-19T17:00:00Z",
    direction: "outbound",
    userId: "another",
    from: rep.phone,
  };
  assert.equal(repForCall(c, [rep]), undefined);
  assert.equal(repForCall({ ...c, userId: undefined }, [rep])?.slug, "luis");
  assert.equal(
    answered({ ...c, meta: { call: { status: "no-answer" } } }),
    false,
  );
  assert.equal(
    answered({ ...c, meta: { call: { status: "completed" } } }),
    true,
  );
});
test("Won credit survives moving/reassigning the live opportunity into onboarding", () => {
  const range = dateRange(
    "Today",
    null,
    null,
    new Date("2026-12-19T20:00:00Z"),
  );
  const moved: Deal = {
    id: "sale",
    name: "Signed client",
    assignedTo: "onboarding-owner",
    contactId: "c",
    pipelineId: "onboarding",
    pipelineStageId: "welcome",
    monetaryValue: 20000,
    status: "open",
  };
  const ledger = [
    {
      id: "sale",
      owner: rep.userId!,
      value: 20000,
      wonAt: "2026-12-19T17:00:00Z",
    },
  ];
  const m = metrics(
    rep,
    [],
    [],
    [moved],
    ledger,
    range.start,
    range.end,
    range,
  );
  assert.equal(m.wonValue, 20000);
  assert.equal(m.wonCount, 1);
  assert.equal(m.openValue, 0);
  assert.equal(m.monthlyWon, 20000);
  assert.equal(
    metrics(
      rep,
      [],
      [],
      [],
      ledger,
      range.previousStart,
      range.previousEnd,
      range,
    ).wonCount,
    0,
  );
});
test("Show rate excludes future and missing-outcome meetings", () => {
  const range = dateRange(
    "Today",
    null,
    null,
    new Date("2026-12-19T20:00:00Z"),
  );
  const apps = ["showed", "noshow", "confirmed", "cancelled"].map(
    (appointmentStatus, i) => ({
      id: String(i),
      calendarId: rep.calendarId,
      title: "Discovery",
      startTime: "2026-12-19T17:00:00Z",
      appointmentStatus,
    }),
  );
  const m = metrics(
    rep,
    [],
    apps,
    [],
    [],
    range.start,
    range.end,
    range,
    new Date("2026-12-19T20:00:00Z"),
  );
  assert.equal(m.booked, 3);
  assert.equal(m.shows, 1);
  assert.equal(m.elapsedMeetings, 2);
});
test("team Discovery totals skip unmapped calendars instead of blanking the KPI", () => {
  const totals = sumDiscovery([
    { booked: 8, shows: 5, elapsedMeetings: 6 },
    { booked: 11, shows: 7, elapsedMeetings: 8 },
    { booked: null, shows: null, elapsedMeetings: null },
  ]);
  assert.equal(totals.booked, 19);
  assert.equal(totals.shows, 12);
  assert.equal(sumDiscovery([{ booked: null, shows: null, elapsedMeetings: null }]).booked, null);
});
test("call pacing uses elapsed Pacific business days, not every calendar day", () => {
  assert.equal(
    elapsedBusinessDays(
      ["2026-12-18", "2026-12-19", "2026-12-20", "2026-12-21"],
      new Date("2026-12-20T20:00:00Z"),
    ),
    1,
  );
});
test("CSV escapes formulas, commas and quotes", () => {
  assert.equal(csvCell("=SUM(A1)"), `"'=SUM(A1)"`);
  assert.equal(csvCell('a,"b"'), '"a,""b"""');
});
test("GHL pagination fails closed on a stuck cursor and sends no token to URLs", async () => {
  const original = globalThis.fetch;
  let n = 0;
  globalThis.fetch = async (input, init) => {
    assert.ok(!String(input).includes("private-token"));
    assert.equal(
      (init?.headers as Record<string, string>).Authorization,
      "Bearer private-token",
    );
    n++;
    return new Response(
      JSON.stringify({
        opportunities: [{ id: "one" }],
        meta: { nextPageUrl: "next", startAfter: 42, startAfterId: "one" },
      }),
      { status: 200 },
    );
  };
  try {
    await assert.rejects(
      () => new SalesGhlClient("private-token").opportunities(),
      /did not advance/,
    );
    assert.equal(n, 2);
  } finally {
    globalThis.fetch = original;
  }
});
test("monthly deal and Discovery KPIs use the current Pacific month independent of selected dates", () => {
  const range = dateRange(
    "Today",
    null,
    null,
    new Date("2026-12-19T20:00:00Z"),
  );
  const appointments = [
    {
      id: "past",
      calendarId: rep.calendarId,
      title: "Discovery",
      startTime: "2026-12-03T18:00:00Z",
      appointmentStatus: "showed",
    },
    {
      id: "future",
      calendarId: rep.calendarId,
      title: "Discovery",
      startTime: "2026-12-29T18:00:00Z",
      appointmentStatus: "confirmed",
    },
    {
      id: "cancelled",
      calendarId: rep.calendarId,
      title: "Discovery",
      startTime: "2026-12-12T18:00:00Z",
      appointmentStatus: "cancelled",
    },
    {
      id: "next-month",
      calendarId: rep.calendarId,
      title: "Discovery",
      startTime: "2027-01-01T08:00:00Z",
      appointmentStatus: "confirmed",
    },
  ];
  const wins = [
    {
      id: "one",
      owner: rep.userId!,
      value: 120000,
      wonAt: "2026-12-03T18:00:00Z",
    },
    {
      id: "two",
      owner: rep.userId!,
      value: 120000,
      wonAt: "2026-12-18T18:00:00Z",
    },
    {
      id: "nov",
      owner: rep.userId!,
      value: 120000,
      wonAt: "2026-11-30T18:00:00Z",
    },
  ];
  const m = metrics(
    rep,
    [],
    appointments,
    [],
    wins,
    range.start,
    range.end,
    range,
  );
  assert.equal(m.booked, 0);
  assert.equal(m.monthlyBooked, 2);
  assert.equal(m.wonCount, 0);
  assert.equal(m.monthlyWonCount, 2);
  assert.equal(m.monthlyWon, 240000);
  assert.equal(m.monthlyWonContractValue, 240000);
  assert.equal(
    metrics(
      { ...rep, calendarId: "" },
      [],
      appointments,
      [],
      wins,
      range.start,
      range.end,
      range,
    ).monthlyBooked,
    null,
  );
});
test("call export uses date boundaries and complete cursor pagination without conversation scans", async () => {
  const original = globalThis.fetch;
  const since = new Date(Date.now() - 86400000).toISOString();
  let requests = 0;
  globalThis.fetch = async (input) => {
    const url = new URL(String(input));
    assert.equal(url.pathname, "/conversations/messages/export");
    assert.equal(url.searchParams.get("channel"), "Call");
    assert.equal(url.searchParams.get("startDate"), since);
    assert.ok(url.searchParams.get("endDate"));
    requests++;
    const message = {
      id: requests === 1 ? "first" : "second",
      dateAdded: "2026-12-18T18:00:00Z",
      direction: "outbound",
    };
    return new Response(
      JSON.stringify({
        messages: [message],
        total: 2,
        nextCursor: requests === 1 ? "page-two" : null,
      }),
    );
  };
  try {
    const calls = await new SalesGhlClient("test-token").calls(
      since,
    );
    assert.equal(calls.length, 2);
    assert.equal(requests, 2);
  } finally {
    globalThis.fetch = original;
  }
});
test("incomplete call exports are unavailable instead of silently returning lower totals", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ messages: [], total: 15, nextCursor: null }));
  try {
    await assert.rejects(
      () => new SalesGhlClient("test-token").calls("2026-12-18T08:00:00Z"),
      /incomplete/,
    );
  } finally {
    globalThis.fetch = original;
  }
});
test("incomplete call exports retry smaller windows and count a boundary call once", async (t) => {
  const original = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
  const ranges: string[][] = [];
  const since = new Date(Date.now() - 86400000).toISOString();
  globalThis.fetch = async (input) => {
    const params = new URL(String(input)).searchParams;
    ranges.push([params.get("startDate")!, params.get("endDate")!]);
    const ids = [["partial"], ["early", "boundary"], ["boundary", "late"]][
      ranges.length - 1
    ];
    return Response.json({
      total: 2,
      messages: ids.map((id) => ({
        id,
        dateAdded: since,
        direction: "outbound",
      })),
    });
  };
  const result = await new SalesGhlClient("test").calls(since);
  assert.deepEqual(
    result.map((r) => r.id),
    ["early", "boundary", "late"],
  );
  assert.equal(ranges[0][0], ranges[1][0]);
  assert.equal(ranges[1][1], ranges[2][0]);
  assert.equal(ranges[2][1], ranges[0][1]);
});

test("only complete matching call exports are reused and recovery clears the warning", async (t) => {
  const { callsWithFallback, invalidateSalesCache } =
    await import("../src/lib/sales/service");
  t.after(invalidateSalesCache);
  const fail = async () => {
    throw new Error("incomplete");
  };
  const calls: Call[] = [
    { id: "a", dateAdded: new Date().toISOString(), direction: "outbound" },
  ];
  await callsWithFallback("this-month", async () => calls);
  await assert.rejects(callsWithFallback("other-range", fail));
  const stale = await callsWithFallback("this-month", fail);
  assert.ok(stale.staleCallsAt);
  assert.deepEqual(stale.calls, calls);
  await assert.rejects(
    callsWithFallback("this-month", async () => {
      throw Object.assign(new Error("unauthorized"), { status: 401 });
    }),
  );
  assert.deepEqual(await callsWithFallback("this-month", async () => []), {
    calls: [],
    staleCallsAt: undefined,
  });
  invalidateSalesCache();
  await assert.rejects(callsWithFallback("this-month", fail));
});

test("long call reports start with bounded adjacent batches", async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const ranges: [number, number][] = [];
  const since = Date.now() - 55 * 86400000;
  globalThis.fetch = async input => {
    const p = new URL(String(input)).searchParams;
    const start = Date.parse(p.get("startDate")!);
    const end = Date.parse(p.get("endDate")!);
    ranges.push([start, end]);
    assert.ok(end - start <= 3 * 86400000);
    return Response.json({total: 2, messages: [start, end].map(time => ({
      id: String(time), direction: "outbound", dateAdded: new Date(time).toISOString()
    }))});
  };
  const calls = await new SalesGhlClient("test").calls(new Date(since).toISOString());
  assert.equal(ranges.length, 19);
  assert.equal(calls.length, 20);
  assert.equal(ranges[0][0], since);
  for (let i = 1; i < ranges.length; i++) assert.equal(ranges[i][0], ranges[i-1][1]);
});

test("a short batch exposes only observed counts scoped to rep and date", async t => {
  const { IncompleteExport } = await import("../src/lib/sales/client");
  const { observedCallCounts } = await import("../src/lib/sales/service");
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const now = new Date();
  const range = dateRange("Today", null, null, now);
  const row = {id:"1", dateAdded:now.toISOString(), direction:"outbound", userId:rep.userId!, status:"completed"};
  globalThis.fetch = async () => Response.json({total: 6, messages:[
    row,row,{...row,id:"2",direction:"inbound"},{...row,id:"3",userId:"another"},
    {...row,id:"4",dateAdded:range.previousStart},
  ]});
  const client = new SalesGhlClient("test");
  await assert.rejects(client.calls(new Date(+now-60000).toISOString()), err => {
    assert.ok(err instanceof IncompleteExport);
    const result = observedCallCounts(err,range,[rep]);
    assert.equal(result.incomplete,true);
    assert.deepEqual(result.byRep[rep.slug],{dials:1,answers:1});
    const prior = new IncompleteExport(err.records,[{start:range.previousStart,end:new Date(Date.parse(range.start)-1).toISOString()}]);
    assert.equal(observedCallCounts(prior,range,[rep]).incomplete,false);
    return true;
  });
});
