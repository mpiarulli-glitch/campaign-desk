// Writes the Email Team owner onto a client. One owner, or none.
// Sibling rows that are the same lifecycle account (a name plus "with …")
// stay in step, so a grouped hub card has one owner.

import { getDb, nowIso } from "./db";
import { sameLifecycleAccount } from "./email-launch";
import { parseEmailOwnerInput } from "./email-owner";
import { getRevClient, listRevClients } from "./revenue";

export type AssignEmailOwnerResult =
  | { ok: true; emailOwner: string }
  | { ok: false; error: string };

export function assignEmailOwner(clientId: string, raw: string): AssignEmailOwnerResult {
  const owner = parseEmailOwnerInput(raw);
  if (owner === null) {
    return { ok: false, error: "Pick someone on the Email Team, or Unassigned." };
  }
  const client = getRevClient(clientId);
  if (!client) return { ok: false, error: "Unknown client." };

  const ids = new Set<string>([client.id]);
  for (const other of listRevClients(true, { includeArchived: true })) {
    if (other.id !== client.id && sameLifecycleAccount(other.name, client.name)) {
      ids.add(other.id);
    }
  }

  const now = nowIso();
  const db = getDb();
  const update = db.prepare(
    `UPDATE rev_clients SET email_owner = ?, updated_at = ? WHERE id = ?`
  );
  db.transaction(() => {
    for (const id of ids) update.run(owner, now, id);
  })();
  return { ok: true, emailOwner: owner };
}

export function listEmailOwnersByClient(): Map<string, string> {
  const rows = getDb()
    .prepare(`SELECT id, IFNULL(email_owner, '') AS email_owner FROM rev_clients`)
    .all() as Array<{ id: string; email_owner: string }>;
  return new Map(rows.map((row) => [row.id, row.email_owner.trim()]));
}
