import { getDb } from "../db";
export type WonRecord = {
  id: string;
  owner: string;
  value: number;
  wonAt: string;
  contactId?: string | null;
  contractMonths?: number | null;
};
function db() {
  const d = getDb();
  d.exec(
    `CREATE TABLE IF NOT EXISTS sales_won_ledger (id TEXT PRIMARY KEY, owner TEXT NOT NULL, value REAL NOT NULL, wonAt TEXT NOT NULL)`,
  );
  const columns = d.prepare("PRAGMA table_info(sales_won_ledger)").all() as {
    name: string;
  }[];
  if (!columns.some((c) => c.name === "contactId"))
    d.exec("ALTER TABLE sales_won_ledger ADD COLUMN contactId TEXT");
  // When Campaign Desk first learned about the win. Legacy rows stay NULL so they never replay as celebrations.
  if (!columns.some((c) => c.name === "recordedAt"))
    d.exec("ALTER TABLE sales_won_ledger ADD COLUMN recordedAt TEXT");
  // Contract length in months, read from GHL. This may be filled in or
  // corrected after the close, so scans keep it current.
  if (!columns.some((c) => c.name === "contractMonths"))
    d.exec("ALTER TABLE sales_won_ledger ADD COLUMN contractMonths REAL");
  return d;
}
// Immutable original owner/date; pipeline moves and owner reassignment cannot erase sales credit.
// Monetary value follows the latest observed GHL amount so post-win corrections apply on the next sync.
// Returns true only the first time a win is recorded.
export function recordWon(row: WonRecord, recordedAt = new Date().toISOString()) {
  const result = db()
    .prepare(
      "INSERT OR IGNORE INTO sales_won_ledger (id,owner,value,wonAt,contactId,recordedAt,contractMonths) VALUES (@id,@owner,@value,@wonAt,@contactId,@recordedAt,@contractMonths)",
    )
    .run({
      ...row,
      contactId: row.contactId || null,
      recordedAt,
      contractMonths: row.contractMonths || null,
    });
  if (row.contactId) attachWonContact(row.id, row.contactId);
  if (row.contractMonths) setWonContractMonths(row.id, row.contractMonths);
  if (!result.changes) setWonValue(row.id, row.value);
  return result.changes > 0;
}
export function wonRecords() {
  return db()
    .prepare(
      "SELECT id,owner,value,wonAt,contactId,contractMonths FROM sales_won_ledger",
    )
    .all() as WonRecord[];
}
export function setWonContractMonths(id: string, months: number) {
  db()
    .prepare("UPDATE sales_won_ledger SET contractMonths=? WHERE id=?")
    .run(months, id);
}
export function setWonValue(id: string, value: number) {
  db()
    .prepare("UPDATE sales_won_ledger SET value=? WHERE id=?")
    .run(value, id);
}
export type CelebrationWin = Omit<WonRecord, "contactId"> & {
  recordedAt: string;
};
// Fresh wins to celebrate: first recorded after the cursor and actually won recently,
// so backfills of old deals do not set off fireworks.
export function celebrationWins(
  since: string,
  now = new Date(),
  freshForMs = 24 * 60 * 60 * 1000,
) {
  const wonAfter = new Date(now.getTime() - freshForMs).toISOString();
  return db()
    .prepare(
      "SELECT id,owner,value,wonAt,recordedAt,contractMonths FROM sales_won_ledger WHERE recordedAt > ? AND wonAt >= ? ORDER BY recordedAt LIMIT 20",
    )
    .all(since, wonAfter) as CelebrationWin[];
}

export function attachWonContact(id: string, contactId: string) {
  db()
    .prepare(
      "UPDATE sales_won_ledger SET contactId=? WHERE id=? AND contactId IS NULL",
    )
    .run(contactId, id);
}
