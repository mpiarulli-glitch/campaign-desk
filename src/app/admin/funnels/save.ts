"use server";
import { getDb } from "@/lib/db";
import { can, sessionUserSlug } from "@/lib/auth";
import { catalog, valid, type Work } from "./catalog";
export async function save(id: number, w: Work) {
  if (!(await can("page.funnels")) || !(await sessionUserSlug()))
    return "You need Funnels access to save changes.";
  const item = catalog.find((x) => x.id === id);
  if (
    !item ||
    !w ||
    !valid(w, item.steps.length) ||
    JSON.stringify(w).length > 300000
  )
    return "Check the step URL and conversion counts.";
  const key = "funnels:v1:" + id,
    value = JSON.stringify({ ...w, version: w.version + 1 }),
    now = new Date().toISOString();
  const db = getDb();
  const result =
    w.version === 0
      ? db
          .prepare(
            "INSERT OR IGNORE INTO app_settings(key,value,updated_at) VALUES(?,?,?)",
          )
          .run(key, value, now)
      : db
          .prepare(
            "UPDATE app_settings SET value=?, updated_at=? WHERE key=? AND json_extract(value,'$.version')=?",
          )
          .run(value, now, key, w.version);
  return result.changes
    ? ""
    : "Someone else saved changes. Copy your notes and refresh before editing.";
}
