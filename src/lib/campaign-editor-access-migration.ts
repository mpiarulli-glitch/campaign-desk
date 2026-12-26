import type Database from "better-sqlite3";
const KEY = "kristine_assigned_campaign_editing_v1";

/** Apply the owner's requested permission update once; preserve subsequent Access changes. */
export function grantKristineCampaignEditing(database: Database.Database) {
  if (database.prepare("SELECT 1 FROM app_settings WHERE key = ?").get(KEY))
    return;
  const now = new Date().toISOString();
  database.transaction(() => {
    const grant =
      database.prepare(`INSERT INTO user_access (person, capability, allowed, updated_at, updated_by)
      VALUES ('kristine_turner', ?, 1, ?, 'michael')
      ON CONFLICT(person, capability) DO UPDATE SET allowed = 1, updated_at = excluded.updated_at, updated_by = excluded.updated_by`);
    for (const capability of ["tool.campaign_edit", "tool.ai_revise"])
      grant.run(capability, now);
    database
      .prepare(
        "INSERT INTO app_settings (key, value, updated_at) VALUES (?, '1', ?)",
      )
      .run(KEY, now);
  })();
}
