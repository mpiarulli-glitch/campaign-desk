import { getDb, nowIso } from "./db";
import {
  getCampaignById,
  listEmails,
  recordBasecampFollowUp,
} from "./campaigns";
import { getRevClient } from "./revenue";
import { reviewUrl } from "./auth";
import {
  commentOnCard,
  getProjectPeopleForMention,
  mentionHtml,
} from "./basecamp";
import {
  clientReviewFollowupHtml,
  approvalChannelForAssets,
} from "./client-approval";
import { recordFailure } from "./failures";
import { markClientFollowUpSent } from "./lifecycle-board";

const prefix = "approval-once:";
function target(id: string) {
  const c = getCampaignById(id);
  if (
    !c ||
    c.archived_at ||
    c.status !== "in_review" ||
    !c.client_id ||
    !c.basecamp_card_id ||
    !c.basecamp_approval_sent_at ||
    !c.external_token
  )
    return null;
  const client = getRevClient(c.client_id);
  if (
    !client ||
    client.archived_at ||
    !client.basecamp_project_id ||
    !client.basecamp_contact_id
  )
    return null;
  const changed = getDb()
    .prepare(
      "SELECT 1 FROM comments WHERE campaign_id=? AND channel='external' AND created_at>=? LIMIT 1",
    )
    .get(id, c.basecamp_approval_sent_at);
  if (changed) return null;
  return {
    stamp: JSON.stringify([
      c.updated_at,
      c.basecamp_approval_sent_at,
      c.basecamp_card_id,
      c.client_id,
      client.basecamp_project_id,
      client.basecamp_contact_id,
    ]),
    project: client.basecamp_project_id,
    contact: client.basecamp_contact_id,
    card: c.basecamp_card_id,
    c,
  };
}
type Entry = { id: string; stamp: string; due: string };
function read(id: string) {
  const row = getDb()
    .prepare("SELECT value FROM app_settings WHERE key=?")
    .get(prefix + id) as { value: string } | undefined;
  return row ? (JSON.parse(row.value) as Entry) : null;
}
export function reminder(id: string, enable?: boolean) {
  const t = target(id);
  if (enable === false)
    getDb()
      .prepare("DELETE FROM app_settings WHERE key=?")
      .run(prefix + id);
  if (enable === true && t) {
    const entry: Entry = {
      id,
      stamp: t.stamp,
      due: new Date(Date.now() + 48 * 3600000).toISOString(),
    };
    getDb()
      .prepare(
        "INSERT OR REPLACE INTO app_settings(key,value,updated_at) VALUES(?,?,?)",
      )
      .run(prefix + id, JSON.stringify(entry), nowIso());
  }
  const saved = read(id);
  return {
    available: !!t,
    due: saved && saved.stamp === t?.stamp ? saved.due : null,
  };
}
export async function runPendingReminders() {
  const db = getDb();
  const rows = db
    .prepare(
      "SELECT key,value FROM app_settings WHERE key GLOB 'approval-once:*'",
    )
    .all() as { key: string; value: string }[];
  for (const row of rows) {
    const { id, stamp, due } = JSON.parse(row.value) as Entry;
    if (Date.parse(due) > Date.now()) continue;
    const claim = () =>
      db
        .prepare("DELETE FROM app_settings WHERE key=? AND value=?")
        .run(row.key, row.value).changes;
    let claimed = false;
    try {
      const t = target(id);
      if (!t || t.stamp !== stamp) {
        claim();
        continue;
      }
      const people = await getProjectPeopleForMention(t.project);
      const contact = people.find((p) => p.id === t.contact);
      if (!contact?.attachable_sgid || contact.employee) throw Error();
      const emails = listEmails(id);
      const html = clientReviewFollowupHtml(
        {
          clientContactName: contact.name,
          campaignTitle: t.c.title,
          previewUrl: reviewUrl(t.c.external_token),
          channel: approvalChannelForAssets(emails.map((e) => e.kind)),
          itemCount: emails.length,
        },
        mentionHtml(contact),
      );
      // Recheck after the remote lookup, then claim once before any external write.
      if (target(id)?.stamp !== stamp) {
        claim();
        continue;
      }
      if (!claim()) continue;
      claimed = true;
      const result = await commentOnCard(t.project, t.card, html);
      if (!result.ok) throw Error();
      recordBasecampFollowUp(id);
      if (t.c.client_id) markClientFollowUpSent(t.c.client_id);
    } catch {
      if (claimed || claim())
        recordFailure({
          kind: "basecamp_comment",
          subject: "Approval reminder " + id,
          detail: "Could not confirm the scheduled reminder.",
          hint: "Check the card before following up manually.",
        });
    }
  }
}
