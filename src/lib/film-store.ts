import { randomBytes } from "node:crypto";
import { getDb } from "./db";
import { listRevClients } from "./revenue";
import { rowOmitsArchivedClient } from "./active-clients";
import { PRODUCTION_PREDICATE } from "./calendar";
import { parseAds, spoken, type Reel, type Booking, type Change } from "./film";
function table() {
  const db = getDb();
  db.exec(`CREATE TABLE IF NOT EXISTS video_reels(
 id INTEGER PRIMARY KEY AUTOINCREMENT,client TEXT NOT NULL,shoot TEXT NOT NULL,booking TEXT NOT NULL,clips TEXT NOT NULL,version INTEGER NOT NULL DEFAULT 1,token TEXT UNIQUE)`);
  return db;
}
export function selections() {
  const clients = listRevClients(true).map(({ id, name }) => ({ id, name }));
  const bookings = getDb()
    .prepare(
      `SELECT id,client_id,send_date,send_time FROM scheduled_sends s WHERE cancelled_at IS NULL AND client_id IS NOT NULL AND ${PRODUCTION_PREDICATE} AND ${rowOmitsArchivedClient("s.client_id", "s.client_name")} ORDER BY send_date DESC,send_time DESC`,
    )
    .all() as Booking[];
  return { clients, bookings };
}
type Row = Omit<Reel, "clips"> & { clips: string };
function decode(row: Row): Reel {
  return { ...row, clips: JSON.parse(row.clips) };
}
export function reels() {
  return (
    table().prepare("SELECT * FROM video_reels ORDER BY id DESC").all() as Row[]
  ).map(decode);
}
export function addReel(
  clientId: string,
  booking: string,
  title: string,
  raw: string,
) {
  const { clients, bookings } = selections();
  const client = clients.find((x) => x.id === clientId);
  const slot = bookings.find(
    (x) => x.id === booking && x.client_id === clientId,
  );
  if (
    !client ||
    (booking && !slot) ||
    typeof booking !== "string" ||
    typeof title !== "string" ||
    title.length > 120 ||
    (!slot && !title.trim())
  )
    throw Error("Invalid shoot");
  const shoot = [slot?.send_date, slot?.send_time, title.trim()]
    .filter(Boolean)
    .join(" · ");
  const clips = parseAds(raw);
  return decode(
    table()
      .prepare(
        "INSERT INTO video_reels(client,shoot,booking,clips) VALUES(?,?,?,?) RETURNING *",
      )
      .get(client.name, shoot, booking, JSON.stringify(clips)) as Row,
  );
}
export function updateReel(
  id: number,
  version: number,
  action: Change,
  author: string,
) {
  const db = table();
  const row = db
    .prepare("SELECT * FROM video_reels WHERE id=? AND version=?")
    .get(id, version) as Row | undefined;
  if (!row || !author) return null;
  const r = decode(row);
  if (action.type === "share") r.token ??= randomBytes(32).toString("hex");
  else if (action.type === "revoke") r.token = null;
  else if ("index" in action) {
    const c = r.clips[action.index];
    if (!Number.isInteger(action.index) || !c) throw Error("Invalid take");
    if (
      action.type === "state" &&
      ["To film", "Got it", "Retake"].includes(action.value)
    )
      c.state = action.value;
    else if (
      action.type === "resolve" &&
      Number.isInteger(action.note) &&
      c.notes[action.note]
    )
      c.notes[action.note].done = !c.notes[action.note].done;
    else if (
      (action.type === "edit" || action.type === "note") &&
      typeof action.value === "string" &&
      action.value.trim() &&
      action.value.length <= 3500
    ) {
      if (action.type === "note")
        c.notes.push({ author, message: action.value.trim(), done: false });
      else if (c.text !== action.value.trim()) {
        c.text = action.value.trim();
        if (c.state === "Got it") c.state = "Retake";
      }
    } else throw Error("Invalid change");
  } else throw Error("Invalid action");
  const saved = db
    .prepare(
      "UPDATE video_reels SET token=?,clips=?,version=version+1 WHERE id=? AND version=? RETURNING *",
    )
    .get(r.token, JSON.stringify(r.clips), id, version) as Row | undefined;
  return saved ? decode(saved) : null;
}
export function publicReel(token: string) {
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  const row = table()
    .prepare("SELECT * FROM video_reels WHERE token=?")
    .get(token) as Row | undefined;
  if (!row) return null;
  return {
    client: row.client,
    takes: decode(row)
      .clips.filter((c) => spoken(c.kind))
      .map(({ kind, text }) => ({ kind, text })),
  };
}
