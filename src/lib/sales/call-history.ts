import { getDb } from "../db";
import { LOCATION_ID, type Call } from "./model";

const day = 86400000;
export type History = ReturnType<typeof callHistory>;

// Cache only settled windows. Keep the tail live so in-progress calls can
// change status. Recheck older windows for late imports and corrections.
export function callHistory(scope: string, db = getDb(), now = Date.now()) {
  db.exec(`CREATE TABLE IF NOT EXISTS sales_call_windows (
 scope TEXT NOT NULL, start TEXT NOT NULL, stop TEXT NOT NULL,
 verified INTEGER NOT NULL, records TEXT,
 PRIMARY KEY(scope,start,stop)
)`);
  db.prepare("DELETE FROM sales_call_windows WHERE verified < ?").run(
    now - 14 * day,
  );
  const key = LOCATION_ID + ":" + scope;
  const lookup = db.prepare(
    "SELECT verified,records FROM sales_call_windows WHERE scope=? AND start=? AND stop=?",
  );
  const write = db.prepare(`INSERT INTO sales_call_windows VALUES (?,?,?,?,?)
 ON CONFLICT(scope,start,stop) DO UPDATE SET verified=excluded.verified,records=excluded.records
 WHERE excluded.verified >= verified AND (excluded.records IS NOT NULL OR records IS NULL)`);
  let oldest: number | undefined;
  return {
    get delayedAt() {
      return oldest === undefined ? undefined : new Date(oldest).toISOString();
    },
    fallback(start: string, stop: string) {
      const prior = this.read(start, stop);
      if (!prior || prior.split || now - prior.at >= 2 * day) return;
      oldest = Math.min(oldest ?? now, prior.at);
      return prior.calls;
    },
    read(start: string, stop: string) {
      const row = lookup.get(key, start, stop) as
        { verified: number; records: string | null } | undefined;
      if (!row) return;
      if (row.records === null) return { split: true as const };
      const ttl = now - Date.parse(stop) < 2 * day ? 3600000 : day;
      return {
        split: false as const,
        calls: JSON.parse(row.records) as Call[],
        at: row.verified,
        fresh: now - row.verified < ttl,
      };
    },
    save(start: string, stop: string, calls: Call[] | null) {
      if (Date.parse(stop) > now - 3600000) return;
      // A null row records a split to revisit only the unverified children.
      // Never persist message bodies, recordings or arbitrary CRM metadata.
      const records = calls?.map(
        ({
          id,
          contactId,
          dateAdded,
          userId,
          direction,
          from,
          status,
          meta,
        }) => ({
          id,
          contactId,
          dateAdded,
          userId,
          direction,
          from: userId ? undefined : from,
          status,
          meta: { call: { status: meta?.call?.status } },
        }),
      );
      write.run(
        key,
        start,
        stop,
        now,
        records ? JSON.stringify(records) : null,
      );
    },
  };
}
