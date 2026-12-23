import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  accountActivityKey,
  ACTIVITY_READ_IDS_KEY,
} from "../src/lib/activity-read";

test("Kristine's campaigns, folders, and notifications stay on her account", async (t) => {
  const cwd = process.cwd(),
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "cd-kristine-"));
  process.chdir(dir);
  const { getDb, closeDbForTests } = await import("../src/lib/db");
  t.after(() => {
    closeDbForTests();
    process.chdir(cwd);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const { createRevClient } = await import("../src/lib/revenue");
  const c = await import("../src/lib/campaigns");
  const { scopeCampaignsToAccount, assignedCampaignViewer } = await import(
    "../src/lib/campaign-account-scope"
  );
  const { loadCampaignMonthDesk } = await import(
    "../src/lib/campaign-month-desk-load"
  );
  const { listDueApprovalFollowups } = await import(
    "../src/lib/approval-followup-nudge"
  );
  const db = getDb();
  const own = createRevClient({
    name: "Kristine account",
    businessModel: "b2b",
  });
  const other = createRevClient({
    name: "Michael account",
    businessModel: "b2b",
  });
  db.prepare("UPDATE rev_clients SET email_owner = ? WHERE id = ?").run(
    "kristine_turner",
    own.id,
  );
  db.prepare("UPDATE rev_clients SET email_owner = ? WHERE id = ?").run(
    "michael",
    other.id,
  );
  const rows = [own, other].map((client) =>
    c.createCampaign({
      title: client.name,
      clientId: client.id,
      clientName: client.name,
      htmlContent: "<p>Hello</p>",
    }),
  );
  const assigned = c.createCampaign({
    title: "Explicit review assignment",
    clientId: other.id,
    clientName: other.name,
    htmlContent: "<p>Hello</p>",
  });
  const unassigned = c.createCampaign({
    title: "Unassigned",
    htmlContent: "<p>Hello</p>",
  });
  db.prepare(
    "UPDATE campaigns SET internal_review_assignee = 'Kristine Turner' WHERE id = ?",
  ).run(assigned.id);
  for (const row of [...rows, assigned, unassigned]) {
    c.addComment({
      campaignId: row.id,
      authorName: "Taylor Green",
      body: "Please revise",
      type: "general",
    });
    db.prepare(
      "UPDATE campaigns SET status = 'internal_review', internal_review_sent_at = '2026-12-01T12:00:00Z' WHERE id = ?",
    ).run(row.id);
  }
  const session = { role: "forecast", person: "kristine_turner" };
  const all = c.listCampaigns();
  assert.deepEqual(
    new Set(scopeCampaignsToAccount(all, session).map((x) => x.id)),
    new Set([rows[0].id, assigned.id]),
  );
  assert.equal(
    scopeCampaignsToAccount(all, { role: "admin", person: null }).length,
    4,
  );
  assert.equal(
    assignedCampaignViewer({ role: "admin", person: "kristine_turner" }),
    "kristine_turner",
  );
  const ids = new Set([rows[0].id, assigned.id]);
  assert.ok(
    c
      .listActivity(150, undefined, null, "kristine_turner")
      .every((item) => ids.has(item.campaign_id)),
  );
  assert.equal(
    c.listActivity(150, undefined, null, "kristine_turner").length,
    2,
  );
  assert.deepEqual(
    new Set(
      listDueApprovalFollowups("2026-12-20T12:00:00Z", "kristine_turner").map(
        (x) => x.campaignId,
      ),
    ),
    ids,
  );
  const desk = loadCampaignMonthDesk(session, null);
  assert.ok(!JSON.stringify(desk).includes(unassigned.id));
  assert.ok(!JSON.stringify(desk).includes(rows[1].id));
  const hub = await import("../src/lib/hub-work");
  db.prepare(
    "UPDATE campaigns SET status = 'in_review', updated_at = '2026-12-14T12:00:00Z'",
  ).run();
  const home = hub.readHubHome(
    hub.viewerFromSession({ role: "forecast", person: "kristine_turner" }),
    new Date("2026-12-20T12:00:00Z"),
  );
  assert.equal(home.lead, false);
  const sync = await hub.syncHubTodos({ person: "kristine_turner" });
  assert.equal(sync.ok, false);
  assert.match(sync.error || "", /your own Basecamp account/);
  assert.equal(home.viewer, "kristine_turner");
  assert.ok(
    home.radar.lines
      .filter((x) => x.kind === "approval")
      .every((x) => ids.has(x.id.replace("approval:", ""))),
  );
  assert.equal(hub.isLeadViewer({ person: "michael", isAdmin: true }), true);
  // Moving an account to Michael immediately removes access; no browser filter can restore it.
  db.prepare("UPDATE rev_clients SET email_owner = 'michael' WHERE id = ?").run(
    own.id,
  );
  assert.deepEqual(
    scopeCampaignsToAccount(all, session).map((x) => x.id),
    [assigned.id],
  );
  assert.notEqual(
    accountActivityKey(ACTIVITY_READ_IDS_KEY, "michael"),
    accountActivityKey(ACTIVITY_READ_IDS_KEY, "kristine_turner"),
  );
});
