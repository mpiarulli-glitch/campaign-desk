import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

test("duplicate accounts collapse in the picker and merge without losing history", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cd-client-dupes-"));
  const originalCwd = process.cwd();
  process.chdir(tmp);
  const { closeDbForTests, getDb } = await import("../src/lib/db");
  closeDbForTests();

  t.after(() => {
    closeDbForTests();
    process.chdir(originalCwd);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const revenue = await import("../src/lib/revenue");
  const campaigns = await import("../src/lib/campaigns");
  const dupes = await import("../src/lib/client-duplicates");
  const picker = await import("../src/lib/basecamp-clients");
  const { updateRevClient, getRevClient, listRevClients, createRevClient } = revenue;

  const real = createRevClient({ name: "Top Notch Auto", businessModel: "home_service" });
  updateRevClient(real.id, {
    basecampProjectId: "29833578",
    contactName: "Alex Rivera",
    contactEmail: "alex@topnotch-auto.example",
    website: "topnotch-auto.com",
  });
  const stub = createRevClient({ name: "Top Notch Auto", businessModel: "home_service" });
  const alliance = createRevClient({ name: "Alliance Tops", businessModel: "home_service" });
  const harbor = createRevClient({ name: "Harbor & Co", businessModel: "b2b" });
  updateRevClient(harbor.id, { contactEmail: "sam@harbor.example" });
  const harborCopy = createRevClient({ name: "Harbor and Co", businessModel: "home_service" });

  getDb().prepare(`UPDATE rev_clients SET created_at = ? WHERE id = ?`).run("2024-03-01T12:00:00.000Z", real.id);

  campaigns.createCampaign({
    title: "Spring service special",
    clientName: "Top Notch Auto",
    clientId: real.id,
    htmlContent: "<p>Hi</p>",
  });
  const now = new Date().toISOString();
  getDb()
    .prepare(
      `INSERT INTO snapshot_wins (id, client_id, body, happened_on, week_start, logged_by, sort_order, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?)`
    )
    .run("win_top", real.id, "Booked the spring push", "2026-03-02", "2026-03-02", "michael", now);
  getDb()
    .prepare(
      `INSERT INTO forecast_tasks (id, person, task_date, client, notes, hours, basecamp_project_id, created_at, updated_at)
       VALUES (?, 'michael', '2026-03-03', 'Top Notch Auto', 'Write the email', 2, '29833578', ?, ?)`
    )
    .run("task_top", now, now);
  getDb()
    .prepare(
      `INSERT INTO forecast_time_logs (id, task_id, person, logged_date, hours, created_at)
       VALUES ('log_top', 'task_top', 'michael', '2026-03-03', 1.5, ?)`
    )
    .run(now);
  getDb()
    .prepare(
      `INSERT INTO rev_metrics (id, client_id, month, revenue, orders, note, created_at, updated_at)
       VALUES ('met_real', ?, '2026-02', 1200, 4, 'February', ?, ?)`
    )
    .run(real.id, now, now);
  getDb()
    .prepare(
      `INSERT INTO rev_metrics (id, client_id, month, revenue, orders, note, created_at, updated_at)
       VALUES ('met_stub', ?, '2026-02', 50, 1, 'stub month', ?, ?)`
    )
    .run(stub.id, now, now);
  getDb()
    .prepare(
      `INSERT INTO scheduled_sends (id, client_id, client_name, title, send_date, created_at, updated_at)
       VALUES ('send_copy', ?, 'Harbor and Co', 'Welcome', '2026-04-01', ?, ?)`
    )
    .run(harborCopy.id, now, now);

  const groups = dupes.listDuplicateGroups();
  const top = groups.find((group) => group.members.some((member) => member.name === "Top Notch Auto"));
  assert.ok(top);
  assert.equal(top!.survivorId, real.id);
  const harborGroup = groups.find((group) =>
    group.members.some((member) => member.id === harbor.id)
  );
  assert.ok(harborGroup);
  assert.equal(harborGroup!.survivorId, harbor.id);

  const shown = dupes.activeClientsForForecastPicker(
    listRevClients(false).map((client) => ({
      id: client.id,
      name: client.name,
      basecamp_project_id: client.basecamp_project_id || "",
      active: client.active,
    }))
  );
  const topShown = shown.filter((client) => client.name === "Top Notch Auto");
  assert.equal(topShown.length, 1);
  assert.equal(topShown[0].id, real.id);
  assert.ok(shown.some((client) => client.id === alliance.id));

  const built = picker.buildForecastPicker(shown, [
    { id: 29833578, name: "Top Notch Auto" },
    { id: 1002, name: "Pinnacle Roofing Growth OS - Powered by the Empire Method" },
    { id: 4242, name: "Empire Leadership HQ" },
  ]);
  assert.equal(built.clients.filter((client) => client.name === "Top Notch Auto").length, 1);
  assert.equal(built.clients.some((client) => client.id === "project:29833578"), false);
  assert.equal(
    built.clients.some((client) => client.name.includes("(#")),
    false
  );
  assert.ok(built.clients.some((client) => /Pinnacle Roofing Growth OS/.test(client.name)));
  assert.equal(built.internals.some((row) => row.name === "Empire Leadership HQ"), true);
  assert.equal(built.clients.some((client) => client.name.includes("(#")), false);

  const both = picker.buildForecastPicker(
    [
      { id: real.id, name: "Top Notch Auto", basecamp_project_id: "29833578", active: 1 },
      { id: stub.id, name: "Top Notch Auto", basecamp_project_id: "", active: 1 },
    ],
    []
  );
  assert.equal(both.clients.length, 2);
  assert.ok(both.clients.every((client) => client.name === "Top Notch Auto"));

  const reuse = dupes.clientCreateDecision("Top Notch Auto, LLC");
  assert.equal(reuse.action, "reuse");
  if (reuse.action === "reuse") assert.equal(reuse.client.id, real.id);
  assert.equal(dupes.clientNameIsTaken("top notch auto"), true);

  const before = listRevClients(true, { includeArchived: true }).length;
  assert.throws(() => dupes.mergeDuplicateGroup({ survivorId: real.id, confirm: "no" }), /Confirm/);
  assert.throws(() => dupes.mergeDuplicateGroup({ survivorId: stub.id, confirm: "merge" }), /not the one to keep/);

  const merged = dupes.mergeDuplicateGroup({ survivorId: real.id, confirm: "merge", archivedBy: "michael" });
  assert.equal(merged.alreadyMerged, false);
  assert.deepEqual(merged.loserIds, [stub.id]);
  assert.equal(getRevClient(stub.id)?.archived_at ? 1 : 0, 1);
  assert.equal(getRevClient(stub.id)?.active, 0);
  const campaign = getDb().prepare(`SELECT client_id FROM campaigns`).get() as { client_id: string };
  assert.equal(campaign.client_id, real.id);
  const win = getDb().prepare(`SELECT client_id FROM snapshot_wins`).get() as { client_id: string };
  assert.equal(win.client_id, real.id);
  const metric = getDb()
    .prepare(`SELECT revenue, note FROM rev_metrics WHERE client_id = ? AND month = '2026-02'`)
    .get(real.id) as { revenue: number; note: string };
  assert.equal(metric.revenue, 1250);
  assert.match(metric.note, /February/);
  assert.match(metric.note, /stub month/);
  const stubMetrics = getDb()
    .prepare(`SELECT COUNT(*) AS n FROM rev_metrics WHERE client_id = ?`)
    .get(stub.id) as { n: number };
  assert.equal(stubMetrics.n, 0);
  const task = getDb().prepare(`SELECT client, hours FROM forecast_tasks WHERE id = 'task_top'`).get() as {
    client: string;
    hours: number;
  };
  assert.equal(task.client, "Top Notch Auto");
  assert.equal(task.hours, 2);
  const logged = getDb().prepare(`SELECT hours FROM forecast_time_logs WHERE id = 'log_top'`).get() as {
    hours: number;
  };
  assert.equal(logged.hours, 1.5);
  assert.equal(listRevClients(true, { includeArchived: true }).length, before);

  const again = dupes.mergeDuplicateGroup({ survivorId: real.id, confirm: "merge" });
  assert.equal(again.alreadyMerged, true);
  assert.equal(
    dupes.listOpenDuplicateGroups().some((group) => group.survivorId === real.id),
    false
  );
  const still = getDb()
    .prepare(`SELECT revenue FROM rev_metrics WHERE client_id = ? AND month = '2026-02'`)
    .get(real.id) as { revenue: number };
  assert.equal(still.revenue, 1250);

  const harborMerge = dupes.mergeDuplicateGroup({
    survivorId: harbor.id,
    confirm: "merge",
  });
  assert.equal(harborMerge.alreadyMerged, false);
  const send = getDb().prepare(`SELECT client_id, client_name FROM scheduled_sends`).get() as {
    client_id: string;
    client_name: string;
  };
  assert.equal(send.client_id, harbor.id);
  assert.equal(send.client_name, "Harbor & Co");

  updateRevClient(alliance.id, { active: false });
  const archivedOnly = createRevClient({ name: "Quiet Shop", businessModel: "b2b" });
  getDb().prepare(`UPDATE rev_clients SET archived_at = ?, active = 0 WHERE id = ?`).run(now, archivedOnly.id);
  const decision = dupes.clientCreateDecision("Quiet Shop");
  assert.equal(decision.action, "archived");

  const afterPicker = dupes.activeClientsForForecastPicker(
    listRevClients(false).map((client) => ({ id: client.id, name: client.name }))
  );
  assert.equal(afterPicker.filter((client) => client.name === "Top Notch Auto").length, 1);
  assert.equal(afterPicker[0] && afterPicker.find((client) => client.name === "Top Notch Auto")?.id, real.id);
});
