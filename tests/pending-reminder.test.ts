import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
test("approval reminders require opt-in and stop on cancellation, feedback or approval", async (t) => {
  const cwd = process.cwd(),
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "pending-"));
  process.chdir(dir);
  process.env.BASECAMP_ACCOUNT_ID = "999";
  process.env.BASECAMP_CLIENT_ID = "test";
  process.env.BASECAMP_CLIENT_SECRET = "test";
  const real = globalThis.fetch;
  let requests = 0;
  globalThis.fetch = async () => {
    requests++;
    throw Error("Network disabled");
  };
  t.after(() => {
    globalThis.fetch = real;
    process.chdir(cwd);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const { createRevClient } = await import("../src/lib/revenue");
  const { getDb } = await import("../src/lib/db");
  const { createCampaign, addComment } = await import("../src/lib/campaigns");
  const { reminder, runPendingReminders } =
    await import("../src/lib/pending-reminder");
  const client = createRevClient({ name: "Sample", businessModel: "b2b" });
  const db = getDb();
  db.prepare(
    "UPDATE rev_clients SET basecamp_project_id='12345678',basecamp_contact_id=12 WHERE id=?",
  ).run(client.id);
  const make = () => {
    const { id } = createCampaign({
      title: "Example",
      clientId: client.id,
      clientName: client.name,
      htmlContent: "<p>hello</p>",
    });
    db.prepare(
      "UPDATE campaigns SET status='in_review', basecamp_card_id='3333',basecamp_approval_sent_at='2026-01-01' WHERE id=?",
    ).run(id);
    return id;
  };
  const id = make();
  assert.deepEqual(reminder(id), { available: true, due: null });
  assert.ok(Date.parse(reminder(id, true).due!) > Date.now() + 47 * 3600000);
  assert.equal(reminder(id, false).due, null);
  reminder(id, true);
  addComment({
    campaignId: id,
    authorName: "Sample",
    body: "Revise",
    type: "general",
    channel: "external",
  });
  assert.equal(reminder(id).due, null);
  const other = make();
  reminder(other, true);
  db.prepare("UPDATE campaigns SET status='approved' WHERE id=?").run(other);
  db.prepare(
    "UPDATE app_settings SET value=json_set(value,'$.due','2026-01-01') WHERE key GLOB 'approval-once:*'",
  ).run();
  await runPendingReminders();
  assert.equal(requests, 0);
  assert.equal(
    db
      .prepare("SELECT key FROM app_settings WHERE key GLOB 'approval-once:*'")
      .all().length,
    0,
  );
  await t.test(
    "overlapping cron runs post a single comment on the original card",
    async () => {
      db.prepare(
        "INSERT OR REPLACE INTO app_settings(key,value,updated_at) VALUES('basecamp_tokens',?,?)",
      ).run(
        JSON.stringify({
          access_token: "TEST",
          refresh_token: "test",
          expires_at: Date.now() + 3600000,
        }),
        new Date().toISOString(),
      );
      const posts: string[] = [];
      globalThis.fetch = async (url, init) => {
        if (init?.method === "POST") {
          posts.push(String(url));
          return Response.json({ id: 33 });
        }
        return Response.json([
          {
            id: 12,
            name: "Test client",
            client: true,
            attachable_sgid: "sgid",
          },
        ]);
      };
      const active = make();
      reminder(active, true);
      await runPendingReminders();
      assert.equal(posts.length, 0);
      db.prepare(
        "UPDATE app_settings SET value=json_set(value,'$.due','2020-01-01') WHERE key GLOB 'approval-once:*'",
      ).run();
      await Promise.all([runPendingReminders(), runPendingReminders()]);
      assert.equal(posts.length, 1);
      assert.match(
        posts[0],
        /buckets\/12345678\/recordings\/3333\/comments.json/,
      );
      assert.equal(reminder(active).due, null);
    },
  );
});
