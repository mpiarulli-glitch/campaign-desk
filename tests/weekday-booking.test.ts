import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHmac } from "node:crypto";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  calendarDateInTimeZone,
  isWeekdayYmd,
  nextMondayFriday,
  WEEKDAY_ONLY_ERROR,
} from "../src/lib/scheduling-rules";

const globalAls = globalThis as { AsyncLocalStorage?: typeof AsyncLocalStorage };
if (!globalAls.AsyncLocalStorage) globalAls.AsyncLocalStorage = AsyncLocalStorage;

const SESSION_SECRET = "weekday-booking-test-secret";

function addDays(ymd: string, days: number): string {
  const [year, month, day] = ymd.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

test("a calendar date's weekday ignores the Los Angeles shift of UTC midnight", () => {
  assert.equal(isWeekdayYmd("2026-12-04"), true);
  assert.equal(isWeekdayYmd("2026-12-07"), true);
  assert.equal(isWeekdayYmd("2026-12-05"), false);
  assert.equal(isWeekdayYmd("2026-12-06"), false);
  assert.equal(isWeekdayYmd("2026-02-31"), false);
  // Saturday 00:00 UTC is still Friday evening in Los Angeles. The check has
  // to use the calendar date, or this Saturday would look like a Friday.
  const saturdayMidnightUtc = new Date("2026-12-05T00:00:00.000Z");
  assert.equal(
    calendarDateInTimeZone(saturdayMidnightUtc, "America/Los_Angeles"),
    "2026-12-04"
  );
  assert.equal(isWeekdayYmd("2026-12-05"), false);
});

test("next Monday–Friday follows the Pacific calendar, including Friday evening", () => {
  // Wednesday morning Pacific. The old prefill (today+3, then toISOString)
  // started on Saturday.
  const wednesdayMorning = new Date("2026-12-02T17:34:00.000Z");
  assert.equal(
    calendarDateInTimeZone(wednesdayMorning, "America/Los_Angeles"),
    "2026-12-02"
  );
  assert.deepEqual(nextMondayFriday(wednesdayMorning), {
    start: "2026-12-07",
    end: "2026-12-11",
  });

  // Friday 5:30 PM Pacific is already Saturday in UTC.
  const fridayEvening = new Date("2026-12-05T01:30:00.000Z");
  assert.equal(fridayEvening.toISOString().slice(0, 10), "2026-12-05");
  assert.equal(
    calendarDateInTimeZone(fridayEvening, "America/Los_Angeles"),
    "2026-12-04"
  );
  assert.deepEqual(nextMondayFriday(fridayEvening), {
    start: "2026-12-07",
    end: "2026-12-11",
  });

  // Monday evening Pacific is Tuesday in UTC. The window stays this week.
  const mondayEvening = new Date("2026-12-08T01:30:00.000Z");
  assert.equal(mondayEvening.toISOString().slice(0, 10), "2026-12-08");
  assert.deepEqual(nextMondayFriday(mondayEvening), {
    start: "2026-12-07",
    end: "2026-12-11",
  });
});

function adminCookie(): string {
  const payload = `admin:${Date.now()}`;
  const signature = createHmac("sha256", SESSION_SECRET).update(payload).digest("hex");
  return `${payload}.${signature}`;
}

async function withCookies<T>(token: string | null, fn: () => Promise<T>): Promise<T> {
  const { RequestCookies } = await import("next/dist/compiled/@edge-runtime/cookies");
  const { workAsyncStorage } = await import(
    "next/dist/server/app-render/work-async-storage.external.js"
  );
  const { workUnitAsyncStorage } = await import(
    "next/dist/server/app-render/work-unit-async-storage.external.js"
  );
  const headers = new Headers();
  if (token) headers.set("cookie", `cd_session=${token}`);
  const jar = new RequestCookies(headers);
  const workStore = { route: "/api/test" };
  const workUnit = { type: "request", phase: "render", cookies: jar };
  return workAsyncStorage.run(workStore as never, () =>
    workUnitAsyncStorage.run(workUnit as never, fn)
  );
}

const BRIEF = {
  locations: "Looda House Pawn",
  onsiteContactName: "Sean",
  onsiteContactPhone: "9516007667",
  additionalNotes: "None",
};

test("weekend production dates are refused on every create and reschedule path", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cd-weekday-booking-"));
  const originalCwd = process.cwd();
  const savedEnv = {
    SESSION_SECRET: process.env.SESSION_SECRET,
    BASECAMP_CAMPFIRE_URL: process.env.BASECAMP_CAMPFIRE_URL,
    BASECAMP_VIDEO_EDITING_CAMPFIRE_URL: process.env.BASECAMP_VIDEO_EDITING_CAMPFIRE_URL,
    BASECAMP_VIDEO_EDITING_PROJECT_ID: process.env.BASECAMP_VIDEO_EDITING_PROJECT_ID,
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    EMAIL_FROM: process.env.EMAIL_FROM,
  };
  process.env.SESSION_SECRET = SESSION_SECRET;
  delete process.env.BASECAMP_CAMPFIRE_URL;
  delete process.env.BASECAMP_VIDEO_EDITING_CAMPFIRE_URL;
  delete process.env.BASECAMP_VIDEO_EDITING_PROJECT_ID;
  delete process.env.RESEND_API_KEY;
  delete process.env.EMAIL_FROM;
  process.chdir(tmp);

  const { closeDbForTests, getDb } = await import("../src/lib/db");
  closeDbForTests();

  t.after(() => {
    closeDbForTests();
    process.chdir(originalCwd);
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const { createRevClient, updateRevClient, getRevClient } = await import("../src/lib/revenue");
  const { getOrCreateScheduleToken, nextWindow, appDateTime } = await import("../src/lib/cadence");
  const scheduling = await import("../src/lib/scheduling");
  const calendar = await import("../src/lib/calendar");
  const campaigns = await import("../src/lib/campaigns");
  const campaignSchedule = await import("../src/lib/campaign-schedule");
  const clientSchedule = await import("../src/lib/client-send-schedule");
  const { POST: postSchedule } = await import("../src/app/api/schedule/[token]/route");
  const { PATCH } = await import("../src/app/api/calendar/[id]/route");
  const { POST: postExtra } = await import("../src/app/api/production/extra-request/route");
  const { POST: postFirst } = await import("../src/app/api/production/first-invite/route");

  const created = createRevClient({ name: "Looda House Pawn", businessModel: "home_service" });
  updateRevClient(created.id, {
    colorWeek: "blue",
    productionCadence: "monthly",
    productionEnrolled: true,
  });
  const client = getRevClient(created.id)!;
  const token = getOrCreateScheduleToken(client.id)!;
  const today = appDateTime().date;
  const window = nextWindow(client, today);
  assert.ok(window);
  const friday = window.end;
  const saturday = addDays(friday, 1);
  assert.equal(isWeekdayYmd(friday), true);
  assert.equal(isWeekdayYmd(saturday), false);
  assert.ok(friday >= today);

  function sendCount(): number {
    return (
      getDb()
        .prepare(`SELECT COUNT(*) AS n FROM scheduled_sends WHERE client_id = ?`)
        .get(client.id) as { n: number }
    ).n;
  }

  async function postExtraBooking(date: string) {
    const request = new Request(`http://localhost/api/schedule/${token}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        mode: "extra",
        date,
        time: "09:00",
        duration: "half",
        note: "None",
        brief: BRIEF,
      }),
    });
    const response = await postSchedule(request, { params: Promise.resolve({ token }) });
    const body = (await response.json()) as { error?: string; send?: { send_date: string } };
    return { status: response.status, body };
  }

  await t.test("Saturday extra POST is refused and Friday is booked", async () => {
    const before = sendCount();
    const refused = await postExtraBooking(saturday);
    assert.equal(refused.status, 400);
    assert.equal(refused.body.error, WEEKDAY_ONLY_ERROR);
    assert.equal(sendCount(), before);

    const booked = await postExtraBooking(friday);
    assert.equal(booked.status, 201, booked.body.error);
    assert.equal(booked.body.send?.send_date, friday);
    assert.equal(sendCount(), before + 1);
  });

  await t.test("cadence booking refuses a Saturday before it checks the window", async () => {
    const before = sendCount();
    const refused = await scheduling.submitProductionBooking(client, {
      date: saturday,
      time: "09:00",
      duration: "half",
      brief: BRIEF,
    });
    assert.equal(refused.ok, false);
    if (!refused.ok) {
      assert.equal(refused.httpStatus, 400);
      assert.equal(refused.error, WEEKDAY_ONLY_ERROR);
    }
    assert.equal(sendCount(), before);
  });

  await t.test("manual and out-of-cycle admin logs refuse Saturday", async () => {
    const earlySaturday = addDays(window.start, -2);
    assert.equal(isWeekdayYmd(earlySaturday), false);
    const before = sendCount();
    const manual = await scheduling.recordManualProduction(client, {
      date: earlySaturday,
      time: "09:00",
      status: "scheduled",
      notifyClient: false,
      notifyTeam: false,
      advanceAnchor: false,
    });
    assert.equal(manual.ok, false);
    if (!manual.ok) assert.equal(manual.error, WEEKDAY_ONLY_ERROR);

    const manualFriday = await scheduling.recordManualProduction(client, {
      date: friday,
      time: "09:00",
      status: "scheduled",
      notifyClient: false,
      notifyTeam: false,
      advanceAnchor: false,
    });
    // The client extra booking above already took this window.
    assert.equal(manualFriday.ok, false);
    if (!manualFriday.ok) {
      assert.equal(manualFriday.httpStatus, 409);
    }

    const outside = await scheduling.recordOutOfCycleProduction(client, {
      date: saturday,
      time: "09:00",
      status: "scheduled",
      notifyClient: false,
      notifyTeam: false,
    });
    assert.equal(outside.ok, false);
    if (!outside.ok) assert.equal(outside.error, WEEKDAY_ONLY_ERROR);

    const weekdayOutside = addDays(window.end, 3);
    assert.equal(isWeekdayYmd(weekdayOutside), true);
    const logged = await scheduling.recordOutOfCycleProduction(client, {
      date: weekdayOutside,
      time: "09:00",
      status: "scheduled",
      notifyClient: false,
      notifyTeam: false,
    });
    assert.equal(logged.ok, true, logged.ok ? "" : logged.error);
    if (logged.ok) assert.equal(logged.send.send_date, weekdayOutside);
    assert.equal(sendCount(), before + 1);
  });

  await t.test("reschedule refuses a new weekend and leaves an existing Saturday in place", async () => {
    const existing = calendar.createSend({
      clientId: client.id,
      clientName: client.name,
      title: `${client.name} production`,
      sendDate: "2026-12-05",
      sendTime: "09:00",
      requestedByClient: true,
      productionBrief: JSON.stringify({ locations: "Already booked" }),
    });
    const editorial = calendar.createSend({
      clientId: client.id,
      clientName: client.name,
      title: "December newsletter",
      sendDate: "2026-12-04",
      sendTime: "09:00",
    });

    async function patch(id: string, body: Record<string, unknown>) {
      const request = new Request(`http://localhost/api/calendar/${id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const response = await withCookies(adminCookie(), () =>
        PATCH(request, { params: Promise.resolve({ id }) })
      );
      const payload = (await response.json()) as {
        error?: string;
        send?: { send_date: string; note: string };
      };
      return { status: response.status, payload };
    }

    const kept = await patch(existing.id, {
      sendDate: "2026-12-05",
      note: "Still Saturday",
    });
    assert.equal(kept.status, 200, kept.payload.error);
    assert.equal(kept.payload.send?.send_date, "2026-12-05");
    assert.equal(kept.payload.send?.note, "Still Saturday");

    const moved = await patch(existing.id, { sendDate: "2026-12-06" });
    assert.equal(moved.status, 400);
    assert.equal(moved.payload.error, WEEKDAY_ONLY_ERROR);
    assert.equal(calendar.getSend(existing.id)?.send_date, "2026-12-05");

    const editorialSaturday = await patch(editorial.id, { sendDate: "2026-12-05" });
    assert.equal(editorialSaturday.status, 200, editorialSaturday.payload.error);
    assert.equal(editorialSaturday.payload.send?.send_date, "2026-12-05");
  });

  await t.test("a campaign linked to a production cannot move it onto Saturday", async () => {
    const shoot = calendar.createSend({
      clientId: client.id,
      clientName: client.name,
      title: `${client.name} production`,
      sendDate: "2026-12-11",
      sendTime: "09:00",
      requestedByClient: true,
      productionBrief: JSON.stringify({ locations: "Store" }),
    });
    const campaign = campaigns.createCampaign({
      title: "December promo",
      clientName: client.name,
      clientId: client.id,
      htmlContent: "<p>Hi</p>",
    });
    campaignSchedule.setCampaignSchedule(
      campaign.id,
      "2026-12-11T17:00:00.000Z",
      shoot.id
    );
    const refused = campaignSchedule.scheduleCampaign(campaign.id, {
      sendDate: "2026-12-05",
      sendTime: "09:00",
    });
    assert.deepEqual(refused, { error: WEEKDAY_ONLY_ERROR });
    assert.equal(calendar.getSend(shoot.id)?.send_date, "2026-12-11");
    assert.equal(campaigns.getCampaignById(campaign.id)?.status, "draft");

    const emailId = campaigns.listEmails(campaign.id)[0]?.id;
    assert.ok(emailId);
    const packageRefused = clientSchedule.setClientSendSchedule(campaign.id, [
      { emailId, sendDate: "2026-12-05", sendTime: "09:00" },
    ]);
    assert.deepEqual(packageRefused, { error: WEEKDAY_ONLY_ERROR });
    assert.equal(calendar.getSend(shoot.id)?.send_date, "2026-12-11");

    const moved = campaignSchedule.scheduleCampaign(campaign.id, {
      sendDate: "2026-12-11",
      sendTime: "10:00",
      sendId: shoot.id,
    });
    assert.ok("campaign" in moved);
    assert.equal(calendar.getSend(shoot.id)?.send_date, "2026-12-11");
    assert.equal(calendar.getSend(shoot.id)?.send_time, "10:00");
  });

  await t.test("invite windows cannot start or end on a weekend", async () => {
    async function postWindow(
      route: (request: Request) => Promise<Response>,
      body: Record<string, unknown>
    ) {
      const request = new Request("http://localhost/api/production/extra-request", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ clientId: client.id, sendOutreach: false, ...body }),
      });
      const response = await withCookies(adminCookie(), () => route(request));
      const payload = (await response.json()) as { error?: string; request?: { window_start: string; window_end: string } };
      return { status: response.status, payload };
    }

    const openBefore = (
      getDb()
        .prepare(
          `SELECT COUNT(*) AS n FROM extra_production_requests WHERE client_id = ?`
        )
        .get(client.id) as { n: number }
    ).n;

    const saturdayStart = await postWindow(postExtra, {
      windowStart: "2026-12-05",
      windowEnd: "2026-12-09",
    });
    assert.equal(saturdayStart.status, 400);
    assert.equal(saturdayStart.payload.error, WEEKDAY_ONLY_ERROR);

    const sundayEnd = await postWindow(postExtra, {
      windowStart: "2026-12-04",
      windowEnd: "2026-12-06",
    });
    assert.equal(sundayEnd.status, 400);
    assert.equal(sundayEnd.payload.error, WEEKDAY_ONLY_ERROR);

    const openAfter = (
      getDb()
        .prepare(
          `SELECT COUNT(*) AS n FROM extra_production_requests WHERE client_id = ?`
        )
        .get(client.id) as { n: number }
    ).n;
    assert.equal(openAfter, openBefore);

    const weekday = await postWindow(postExtra, {
      windowStart: "2026-12-04",
      windowEnd: "2026-12-07",
    });
    assert.equal(weekday.status, 201, weekday.payload.error);
    assert.equal(weekday.payload.request?.window_start, "2026-12-04");
    assert.equal(weekday.payload.request?.window_end, "2026-12-07");

    const fresh = createRevClient({ name: "First Invite Co", businessModel: "home_service" });
    const firstWeekend = await postWindow(postFirst, {
      clientId: fresh.id,
      windowStart: "2026-12-05",
      windowEnd: "2026-12-09",
      colorWeek: "blue",
      productionCadence: "monthly",
    });
    assert.equal(firstWeekend.status, 400);
    assert.equal(firstWeekend.payload.error, WEEKDAY_ONLY_ERROR);

    const firstWeekday = await postWindow(postFirst, {
      clientId: fresh.id,
      windowStart: "2026-12-07",
      windowEnd: "2026-12-11",
      colorWeek: "blue",
      productionCadence: "monthly",
    });
    assert.equal(firstWeekday.status, 201, firstWeekday.payload.error);
    assert.equal(firstWeekday.payload.request?.window_start, "2026-12-07");
    assert.equal(firstWeekday.payload.request?.window_end, "2026-12-11");
  });
});
