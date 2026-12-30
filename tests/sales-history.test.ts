import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { callHistory } from "../src/lib/sales/call-history";
import { SalesGhlClient, IncompleteExport } from "../src/lib/sales/client";
import { callsWithFallback } from "../src/lib/sales/service";
import { dateRange } from "../src/lib/sales/model";

const day = 86400000;
const iso = (n: number) => new Date(n).toISOString();
test("verified windows survive a new reader, expire, and stay isolated", (t) => {
  const db = new Database(":memory:");
  t.after(() => db.close());
  const now = Date.now(),
    start = iso(now - 8 * day),
    stop = iso(now - 5 * day);
  const h = callHistory("a", db, now);
  h.save(start, stop, [
    {
      id: "1",
      dateAdded: start,
      userId: "agent",
      from: "private",
      direction: "outbound",
      meta: { call: { status: "answered" } },
    },
  ]);
  h.save(start, stop, null);
  const row = callHistory("a", db, now + 10000).read(start, stop);
  assert.ok(row && !row.split && row.fresh);
  assert.equal(row.calls[0].from, undefined);
  assert.equal(row.calls[0].meta?.call?.status, "answered");
  assert.equal(callHistory("b", db, now).read(start, stop), undefined);
  const expired = callHistory("a", db, now + day).read(start, stop);
  assert.ok(expired && !expired.split && !expired.fresh);
  h.save(stop, iso(now), []);
  assert.equal(h.read(stop, iso(now)), undefined);
});
test("a short historical export retries only unresolved branches and live windows", async (t) => {
  const db = new Database(":memory:");
  t.after(() => db.close());
  const client = new SalesGhlClient("test");
  const start = Date.now() - 7 * day;
  let fail = true;
  const requested: number[] = [];
  client.get = async <T>(_path: string, p: Record<string, string> = {}) => {
    const a = Date.parse(p.startDate);
    requested.push(a);
    const bad = fail && a === start;
    return {
      total: bad ? 2 : 1,
      messages: [
        { id: String(a), direction: "outbound", dateAdded: p.startDate },
      ],
    } as T;
  };
  await assert.rejects(
    client.calls(iso(start), callHistory("test", db)),
    IncompleteExport,
  );
  assert.ok(requested.includes(start + 3 * day));
  requested.length = 0;
  fail = false;
  const recovered = await client.calls(iso(start), callHistory("test", db));
  assert.ok(recovered.some((c) => c.id === String(start + 3 * day)));
  assert.equal(requested.filter((a) => a < start + 6 * day).length, 1);
  requested.length = 0;
  await client.calls(iso(start), callHistory("test", db));
  assert.ok(
    requested.length > 0 && requested.every((a) => a >= start + 6 * day),
  );
});
test("an older gap cannot replace fresh selected-period counts with a stale snapshot", async () => {
  const range = dateRange("This Month");
  await callsWithFallback("prior-gap", async () => []);
  await assert.rejects(
    callsWithFallback(
      "prior-gap",
      async () => {
        throw new IncompleteExport(
          [],
          [
            {
              start: range.previousStart,
              end: iso(Date.parse(range.start) - 1),
            },
          ],
        );
      },
      range,
    ),
    IncompleteExport,
  );
});

test("failed rechecks keep verified history with its original timestamp for at most 48 hours", async (t) => {
  const db = new Database(":memory:");
  t.after(() => db.close());
  const now = Date.now(),
    since = iso(now - 7 * day),
    stop = iso(now - 4 * day);
  callHistory("x", db, now - day).save(since, stop, [
    { id: "verified", dateAdded: since, direction: "outbound" },
  ]);
  const history = callHistory("x", db, now);
  const client = new SalesGhlClient("test");
  client.get = async <T>(_path: string, p: Record<string, string> = {}) =>
    ({ messages: [], total: p.startDate === since ? 1 : 0 }) as T;
  const rows = await client.calls(since, history);
  assert.equal(rows[0].id, "verified");
  assert.equal(history.delayedAt, iso(now - day));
  assert.equal(
    callHistory("x", db, now + day).fallback(since, stop),
    undefined,
  );
  client.get = async () => {
    throw Object.assign(new Error("denied"), { status: 403 });
  };
  await assert.rejects(client.calls(since, history), /denied/);
});
