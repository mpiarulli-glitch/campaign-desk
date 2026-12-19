import { getDb } from "../db";
export type WonRecord = {
  id: string;
  owner: string;
  value: number;
  wonAt: string;
  contactId?: string | null;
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
  return d;
}
// Immutable original owner/date; pipeline moves and owner reassignment cannot erase sales credit.
export function recordWon(row: WonRecord) {
  db()
    .prepare(
      "INSERT OR IGNORE INTO sales_won_ledger (id,owner,value,wonAt,contactId) VALUES (@id,@owner,@value,@wonAt,@contactId)",
    )
    .run({ ...row, contactId: row.contactId || null });
  if (row.contactId) attachWonContact(row.id, row.contactId);
}
export function wonRecords() {
  return db().prepare("SELECT * FROM sales_won_ledger").all() as WonRecord[];
}

export function attachWonContact(id: string, contactId: string) {
  db()
    .prepare(
      "UPDATE sales_won_ledger SET contactId=? WHERE id=? AND contactId IS NULL",
    )
    .run(contactId, id);
}
