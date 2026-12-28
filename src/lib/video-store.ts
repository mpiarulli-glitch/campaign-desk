import { randomBytes } from "node:crypto";
import { getDb } from "./db";
import { clean, script, type Offer, type Saved } from "./video-script";
function table() {
  const db = getDb();
  db.exec(
    "CREATE TABLE IF NOT EXISTS video_offers (id INTEGER PRIMARY KEY AUTOINCREMENT,token TEXT UNIQUE NOT NULL,offer TEXT NOT NULL,version INTEGER DEFAULT 1,mask INTEGER DEFAULT 0)",
  );
  return db;
}
type Row = Omit<Saved, "offer"> & { offer: string };
function decode(row: Row): Saved {
  return { ...row, offer: JSON.parse(row.offer) };
}
export function library() {
  return (
    table()
      .prepare("SELECT * FROM video_offers ORDER BY id DESC")
      .all() as Row[]
  ).map(decode);
}
export function saveOffer(input: Offer, id: number, version: number) {
  const offer = clean(input);
  if (!offer.client) throw Error("Client required");
  const db = table();
  const row = id
    ? db
        .prepare(
          "UPDATE video_offers SET offer=?,version=version+1,mask=CASE WHEN json_extract(offer,'$.kind')=? THEN mask ELSE 0 END WHERE id=? AND version=? RETURNING *",
        )
        .get(JSON.stringify(offer), offer.kind, id, version)
    : db
        .prepare(
          "INSERT INTO video_offers(token,offer) VALUES(?,?) RETURNING *",
        )
        .get(randomBytes(32).toString("hex"), JSON.stringify(offer));
  return row ? decode(row as Row) : null;
}
export function removeOffer(id: number, version: number) {
  return (
    table()
      .prepare("DELETE FROM video_offers WHERE id=? AND version=?")
      .run(id, version).changes === 1
  );
}
export function readSheet(token: string) {
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  const row = table()
    .prepare("SELECT * FROM video_offers WHERE token=?")
    .get(token) as Row | undefined;
  return row
    ? { sheet: script(decode(row).offer), mask: row.mask, version: row.version }
    : null;
}
export function setShot(
  token: string,
  version: number,
  i: number,
  done: boolean,
) {
  if (!Number.isInteger(i) || i < 0 || i > 5 || typeof done !== "boolean")
    return null;
  const row = table()
    .prepare(
      "UPDATE video_offers SET mask=(mask & ?) | ? WHERE token=? AND version=? RETURNING mask",
    )
    .get(~(1 << i), done ? 1 << i : 0, token, version) as
    { mask: number } | undefined;
  return row?.mask ?? null;
}
