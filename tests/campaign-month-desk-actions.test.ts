import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

test("Clients view check-offs count, undo, and stay on the client's own items", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cd-desk-actions-"));
  const originalCwd = process.cwd();
  process.chdir(tmp);

  const actions = await import("../src/lib/campaign-month-desk-actions");
  const { loadCampaignMonthDesk } = await import("../src/lib/campaign-month-desk-load");
  const { withDeskCounts } = await import("../src/lib/lifecycle-hub-desk-count");
  const { buildLifecycleHub } = await import("../src/lib/lifecycle-hub");
  const { getDb, nowIso } = await import("../src/lib/db");

  t.after(() => {
    process.chdir(originalCwd);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const now = nowIso();
  const db = getDb();
  const insert = db.prepare(
    `INSERT INTO rev_clients (id, name, active, monthly_email_quota, created_at, updated_at)
     VALUES (?, ?, 1, ?, ?, ?)`
  );
  insert.run("cl_a", "Guardian Plumbers", 3, now, now);
  insert.run("cl_b", "Ecoworkz", 2, now, now);
  const admin = { role: "admin", person: null };
  const card = (id: string) =>
    loadCampaignMonthDesk(admin, null).clients.find((c) => c.id === id)!;

  await t.test("mark done counts one email this month", () => {
    assert.equal(card("cl_a").thisMonth.done, 0);
    const result = actions.markDeskEmailDone("cl_a", "", "michael");
    assert.deepEqual(result, { ok: true });
    const after = card("cl_a");
    assert.equal(after.thisMonth.done, 1);
    const row = after.months.find((m) => m.role === "current")!.campaigns[0];
    assert.equal(row.title, actions.DEFAULT_MARKED_TITLE);
    assert.equal(row.markedDone, true);
    assert.match(row.note || "", /^Marked done by .+ on /);
  });

  await t.test("the Lifecycle hub shows the same count", () => {
    const hub = withDeskCounts(buildLifecycleHub());
    const client = hub.clients.find((c) => c.id === "cl_a");
    assert.ok(client);
    assert.equal(client.delivered, 1);
    assert.equal(client.remaining, 2);
  });

  await t.test("undo only works on this client's hand-marked rows", () => {
    const row = card("cl_a").months.find((m) => m.role === "current")!.campaigns[0];
    assert.equal(actions.undoDeskEmailDone("cl_b", row.id).ok, false);
    assert.deepEqual(actions.undoDeskEmailDone("cl_a", row.id), { ok: true });
    assert.equal(card("cl_a").thisMonth.done, 0);
    const archived = db
      .prepare(`SELECT archived_at FROM campaigns WHERE id = ?`)
      .get(row.id) as { archived_at: string | null };
    assert.ok(archived.archived_at, "undo archives, it does not delete");
    assert.equal(actions.undoDeskEmailDone("cl_a", row.id).ok, false);
  });

  await t.test("extras add, check off, and refuse other clients", () => {
    assert.deepEqual(actions.addDeskExtra("cl_a", "automation", "Welcome flow", "michael"), {
      ok: true,
    });
    assert.deepEqual(actions.addDeskExtra("cl_a", "deliverable", "Blog post", "michael"), {
      ok: true,
    });
    const list = actions.listDeskExtras("cl_a");
    assert.deepEqual(
      list.map((e) => [e.kind, e.title]),
      [
        ["deliverable", "Blog post"],
        ["automation", "Welcome flow"],
      ]
    );
    const blog = list[0];
    assert.equal(actions.setDeskExtraDone("cl_b", blog.id, true).ok, false);
    assert.deepEqual(actions.setDeskExtraDone("cl_a", blog.id, true), { ok: true });
    const done = actions.listDeskExtras("cl_a").find((e) => e.id === blog.id)!;
    assert.equal(done.done, true);
    assert.ok(done.completedAt);
    assert.equal(actions.listDeskExtras("cl_a").at(-1)!.id, blog.id, "done items sort last");
  });
});
