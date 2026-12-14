import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { paceCounts } from "../src/lib/email-launch";

test("hub header counts follow the clients in view", () => {
  assert.deepEqual(
    paceCounts([
      { pace: "behind", launchOpen: 0 },
      { pace: "behind", launchOpen: 1 },
      { pace: "on_track", launchOpen: 0 },
      { pace: "met", launchOpen: 0 },
    ]),
    { behind: 2, onTrack: 1, met: 1, launching: 1 }
  );
  assert.deepEqual(
    paceCounts([{ pace: "met", launchOpen: 0 }]),
    { behind: 0, onTrack: 0, met: 1, launching: 0 }
  );
});

test("hub deliverable counts match the Clients view and ignore work that does not count", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cd-edh-"));
  const originalCwd = process.cwd();
  process.chdir(tmp);

  const { closeDbForTests, getDb, nowIso } = await import("../src/lib/db");
  const { createCampaign } = await import("../src/lib/campaigns");
  const { currentPeriod } = await import("../src/lib/period");
  const hub = await import("../src/lib/lifecycle-hub");
  const { withDeskCounts } = await import("../src/lib/lifecycle-hub-desk-count");
  const { loadCampaignMonthDesk } = await import("../src/lib/campaign-month-desk-load");

  t.after(() => {
    closeDbForTests();
    process.chdir(originalCwd);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const now = nowIso();
  const period = currentPeriod();
  const db = getDb();
  const insert = db.prepare(
    `INSERT INTO rev_clients (id, name, active, monthly_email_quota, created_at, updated_at)
     VALUES (?, ?, 1, 4, ?, ?)`
  );
  insert.run("cl_sent", "Harbor Dental", now, now);
  insert.run("cl_with", "Harbor Dental with Ads", now, now);
  insert.run("cl_internal", "Lumen Studio", now, now);
  insert.run("cl_archived", "Oak and Iron", now, now);
  for (const id of ["cl_sent", "cl_with", "cl_internal", "cl_archived"]) {
    assert.equal(hub.addClientToHub(id, null, "michael").ok, true);
  }

  const sent = createCampaign({
    title: "Harbor monthly",
    clientName: "Harbor Dental",
    clientId: "cl_sent",
    htmlContent: "<p>Hi</p>",
    boardPeriod: period,
  });
  db.prepare(`UPDATE campaigns SET status = 'in_review' WHERE id = ?`).run(sent.id);

  const revised = createCampaign({
    title: "Harbor revision",
    clientName: "Harbor Dental",
    clientId: "cl_sent",
    htmlContent: "<p>Again</p>",
    boardPeriod: period,
  });
  db.prepare(
    `UPDATE campaigns
        SET status = 'needs_changes', basecamp_approval_sent_at = ?
      WHERE id = ?`
  ).run(now, revised.id);

  const internal = createCampaign({
    title: "Lumen internal",
    clientName: "Lumen Studio",
    clientId: "cl_internal",
    htmlContent: "<p>Internal</p>",
    boardPeriod: period,
  });
  db.prepare(
    `UPDATE campaigns SET status = 'approved', approved_channel = 'internal' WHERE id = ?`
  ).run(internal.id);

  const draft = createCampaign({
    title: "Lumen draft",
    clientName: "Lumen Studio",
    clientId: "cl_internal",
    htmlContent: "<p>Draft</p>",
    boardPeriod: period,
  });
  void draft;

  const withdrawn = createCampaign({
    title: "Oak withdrawn",
    clientName: "Oak and Iron",
    clientId: "cl_archived",
    htmlContent: "<p>Gone</p>",
    boardPeriod: period,
  });
  db.prepare(
    `UPDATE campaigns SET status = 'sent', archived_at = ? WHERE id = ?`
  ).run(now, withdrawn.id);

  const viewed = withDeskCounts(hub.buildLifecycleHub());
  const byId = new Map(viewed.clients.map((client) => [client.id, client]));
  const desk = loadCampaignMonthDesk({ role: "admin", person: null }, null);

  const harbor = viewed.clients.find((client) => client.memberIds.includes("cl_sent"));
  assert.ok(harbor);
  assert.equal(harbor.delivered, 2);
  assert.equal(desk.clients.find((card) => card.id === "cl_sent")?.thisMonth.done, 2);
  assert.equal(harbor.memberIds.includes("cl_with"), true);
  assert.equal(
    viewed.clients.filter((client) => client.memberIds.includes("cl_with")).length,
    1,
    "the partner row is the same account, counted once"
  );

  const lumen = byId.get("cl_internal");
  assert.ok(lumen);
  assert.equal(lumen.delivered, 0);
  assert.equal(desk.clients.find((card) => card.id === "cl_internal")?.thisMonth.done, 0);

  const oak = byId.get("cl_archived");
  assert.ok(oak);
  assert.equal(oak.delivered, 0);
  assert.equal(desk.clients.find((card) => card.id === "cl_archived")?.thisMonth.done, 0);
});
