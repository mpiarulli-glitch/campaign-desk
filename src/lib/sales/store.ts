import { getDb } from "../db";
export type WonRecord = {
  id: string;
  owner: string;
  value: number;
  wonAt: string;
};
function db() {
  const d = getDb();
  d.exec(
    `CREATE TABLE IF NOT EXISTS sales_won_ledger (id TEXT PRIMARY KEY, owner TEXT NOT NULL, value REAL NOT NULL, wonAt TEXT NOT NULL)`,
  );
  return d;
}
// Immutable original owner/date; pipeline moves and owner reassignment cannot erase sales credit.
export function recordWon(row: WonRecord) {
  db()
    .prepare(
      "INSERT OR IGNORE INTO sales_won_ledger (id,owner,value,wonAt) VALUES (@id,@owner,@value,@wonAt)",
    )
    .run(row);
}
export function wonRecords() {
  return db().prepare("SELECT * FROM sales_won_ledger").all() as WonRecord[];
}
