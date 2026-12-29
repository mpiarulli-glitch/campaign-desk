import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SalesGhlClient } from "../src/lib/sales/client";
import {
  invalidateSalesCache,
  salesDashboard,
} from "../src/lib/sales/service";
import { closeDbForTests } from "../src/lib/db";
import {
  dateRange,
  SALES_AUTO_REFRESH_MS,
  SALES_CACHE_TTL_MS,
} from "../src/lib/sales/model";
import { salesRefreshDue, shouldAutoRefresh } from "../src/lib/sales/refresh";

test("auto-refresh interval and cache TTL are five minutes", () => {
  assert.equal(SALES_AUTO_REFRESH_MS, 300_000);
  assert.equal(SALES_CACHE_TTL_MS, 300_000);
  assert.equal(salesRefreshDue(1_000, 1_000 + 299_999), false);
  assert.equal(salesRefreshDue(1_000, 1_000 + 300_000), true);
  assert.equal(
    shouldAutoRefresh({
      hidden: true,
      inFlight: false,
      lastSyncedAt: 1,
      now: 1 + 300_000,
    }),
    false,
  );
  assert.equal(
    shouldAutoRefresh({
      hidden: false,
      inFlight: true,
      lastSyncedAt: 1,
      now: 1 + 300_000,
    }),
    false,
  );
  assert.equal(
    shouldAutoRefresh({
      hidden: false,
      inFlight: false,
      lastSyncedAt: 1,
      now: 1 + 300_000,
    }),
    true,
  );
});

test("sales cache serves fresh GHL data after five minutes and coalesces in-flight reads", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sales-refresh-")),
    cwd = process.cwd();
  const p = SalesGhlClient.prototype;
  const original = {
    users: p.users,
    opportunities: p.opportunities,
    pipelines: p.pipelines,
    calls: p.calls,
    appointments: p.appointments,
    documents: p.documents,
  };
  let loads = 0;
  const delay = () => new Promise((resolve) => setTimeout(resolve, 40));
  p.users = async () => {
    loads++;
    await delay();
    return [];
  };
  p.opportunities = async () => [];
  p.pipelines = async () => [];
  p.calls = async () => [];
  p.appointments = async () => [];
  p.documents = async () => [];
  process.chdir(dir);
  const start = Date.now();
  const realNow = Date.now;
  try {
    Date.now = () => start;
    const range = dateRange("Today", null, null, new Date(start));
    const [first, second] = await Promise.all([
      salesDashboard(range),
      salesDashboard(range),
    ]);
    assert.equal(loads, 1);
    assert.equal(first.syncedAt, second.syncedAt);
    Date.now = () => start + SALES_CACHE_TTL_MS - 1;
    const cached = await salesDashboard(range);
    assert.equal(loads, 1);
    assert.equal(cached.syncedAt, first.syncedAt);
    Date.now = () => start + SALES_CACHE_TTL_MS + 1;
    const fresh = await salesDashboard(range);
    assert.equal(loads, 2);
    assert.notEqual(fresh.syncedAt, first.syncedAt);
    const users = p.users;
    p.users = async () => { throw new Error("GHL is rate limiting requests."); };
    const limited = await salesDashboard(range, true);
    assert.equal(limited.rateLimited, true);
    assert.equal(limited.syncedAt, fresh.syncedAt);
    p.users = async () => { throw new Error("GHL 503 on /users"); };
    const delayed = await salesDashboard(range,true);
    assert.equal(delayed.syncedAt,fresh.syncedAt);
    assert.deepEqual(delayed.delayedSources,["users"]);
    p.users = async () => { throw new Error("GHL 403 on /users"); };
    assert.equal((await salesDashboard(range,true)).delayedSources,undefined);
    p.users = users;
    assert.equal((await salesDashboard(range, true)).rateLimited, undefined);
  } finally {
    Date.now = realNow;
    Object.assign(p, original);
    invalidateSalesCache();
    closeDbForTests();
    process.chdir(cwd);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("sales retries respect the server delay and back off without a header", async () => {
  const { retryDelay } = await import("../src/lib/sales/client");
  assert.equal(retryDelay("12", 0), 12000);
  assert.equal(retryDelay(null, 1), 4000);
  assert.equal(retryDelay("invalid", 0), 2000);
});
