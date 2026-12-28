import { randomBytes } from "node:crypto";
import { getDb } from "./db";
import {
  parts,
  type Review,
  clean,
  script,
  type Offer,
  type Saved,
} from "./video-script";
function table() {
  const db = getDb();
  db.exec(
    "CREATE TABLE IF NOT EXISTS video_offers (id INTEGER PRIMARY KEY AUTOINCREMENT,token TEXT UNIQUE NOT NULL,offer TEXT NOT NULL,version INTEGER DEFAULT 1,mask INTEGER DEFAULT 0)",
  );
  db.exec(`CREATE TABLE IF NOT EXISTS video_reviews(
     id INTEGER PRIMARY KEY AUTOINCREMENT,offer_id INTEGER NOT NULL REFERENCES video_offers(id) ON DELETE CASCADE,
     angle INTEGER NOT NULL,part INTEGER NOT NULL,author TEXT NOT NULL,message TEXT NOT NULL,
     resolved INTEGER DEFAULT 0, version INTEGER NOT NULL)`);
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
          "UPDATE video_offers SET offer=?,version=version+1,mask=CASE WHEN json_extract(offer,'$.kind')=? AND json_extract(offer,'$.plan.shots') IS json_extract(?, '$.plan.shots') THEN mask ELSE 0 END WHERE id=? AND version=? RETURNING *",
        )
        .get(
          JSON.stringify(offer),
          offer.kind,
          JSON.stringify(offer),
          id,
          version,
        )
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
export function reviews() {
  return table()
    .prepare("SELECT * FROM video_reviews ORDER BY resolved,id DESC")
    .all() as Review[];
}
export function postReview(
  id: number,
  version: number,
  angle: number,
  part: number,
  author: string,
  message: string,
) {
  if (
    !Number.isInteger(angle) ||
    angle < 0 ||
    angle >= 10 ||
    !Number.isInteger(part) ||
    !parts[part] ||
    !author.trim() ||
    typeof message !== "string" ||
    !message.trim() ||
    message.length > 2000
  )
    throw Error("Invalid review");
  const result = table()
    .prepare(
      "INSERT INTO video_reviews(offer_id,angle,part,author,message,version) SELECT id,?,?,?,?,version FROM video_offers WHERE id=? AND version=?",
    )
    .run(angle, part, author, message.trim(), id, version);
  if (!result.changes) throw Error("Stale offer");
}
export function resolveReview(id: number, done: boolean) {
  if (
    typeof done !== "boolean" ||
    !table()
      .prepare("UPDATE video_reviews SET resolved=? WHERE id=?")
      .run(Number(done), id).changes
  )
    throw Error("Review unavailable");
}
