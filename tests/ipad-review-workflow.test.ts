import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { keyboardViewport } from "../src/lib/keyboard-viewport";
import { reviewDraftKey, readReviewResume } from "../src/lib/review-drafts";
import { postReview } from "../src/lib/review-request";

test("draft keys isolate accounts, reviews, emails, versions and note types", () => {
  const key = reviewDraftKey("kristine_turner", "review-one", "email-one", "a");
  assert.notEqual(
    key,
    reviewDraftKey("michael", "review-one", "email-one", "a"),
  );
  assert.notEqual(
    key,
    reviewDraftKey("kristine_turner", "review-two", "email-one", "a"),
  );
  assert.notEqual(
    key,
    reviewDraftKey("kristine_turner", "review-one", "email-two", "a"),
  );
  assert.notEqual(
    key,
    reviewDraftKey("kristine_turner", "review-one", "email-one", "b"),
  );
  assert.notEqual(
    key,
    reviewDraftKey("kristine_turner", "review-one", "email-one", "a", "inline"),
  );
  assert.equal(readReviewResume("missing-in-node"), null);
});
test("keyboard layout follows occlusion, not Safari chrome or pinch zoom", () => {
  assert.deepEqual(
    keyboardViewport({
      layoutHeight: 1180,
      visibleHeight: 700,
      offsetTop: 0,
      scale: 1,
      editing: true,
    }),
    { open: true, inset: 480, height: 700 },
  );
  assert.equal(
    keyboardViewport({
      layoutHeight: 1180,
      visibleHeight: 1100,
      offsetTop: 0,
      scale: 1,
      editing: true,
    }).open,
    false,
  );
  assert.equal(
    keyboardViewport({
      layoutHeight: 1180,
      visibleHeight: 600,
      offsetTop: 0,
      scale: 2,
      editing: true,
    }).inset,
    0,
  );
  assert.equal(
    keyboardViewport({
      layoutHeight: 1180,
      visibleHeight: 700,
      offsetTop: 0,
      scale: 1,
      editing: false,
    }).inset,
    0,
  );
  assert.equal(
    keyboardViewport({
      layoutHeight: 1180,
      visibleHeight: 700,
      offsetTop: 100,
      scale: 1,
      editing: true,
    }).inset,
    380,
  );
});
test("an interrupted submit returns an error response so forms can preserve their draft and retry", async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => {
    throw new TypeError("Offline");
  };
  try {
    const response = await postReview("https://example.com/review", {
      method: "POST",
    });
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /Unsent feedback is kept/);
  } finally {
    globalThis.fetch = original;
  }
});
test("review queue excludes other accounts and approved work and orders actual overdue work first", async (t) => {
  const cwd = process.cwd(),
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "cd-review-queue-"));
  process.chdir(dir);
  const { getDb, closeDbForTests } = await import("../src/lib/db");
  t.after(() => {
    closeDbForTests();
    process.chdir(cwd);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const { reviewQueue } = await import("../src/lib/review-queue");
  const { createRevClient } = await import("../src/lib/revenue");
  const c = await import("../src/lib/campaigns");
  const db = getDb();
  const mine = createRevClient({ name: "The Lab", businessModel: "b2b" }),
    other = createRevClient({ name: "Michael account", businessModel: "b2b" });
  db.prepare(
    "UPDATE rev_clients SET email_owner = 'kristine_turner' WHERE id = ?",
  ).run(mine.id);
  db.prepare("UPDATE rev_clients SET email_owner = 'michael' WHERE id = ?").run(
    other.id,
  );
  const make = (
    client: typeof mine,
    status: "internal_review" | "needs_revisions_internal" | "approved",
    due: string,
  ) => {
    const row = c.createCampaign({
      title: client.name + status,
      clientId: client.id,
      clientName: client.name,
      htmlContent: "<p>Hello</p>",
    });
    db.prepare(
      "UPDATE campaigns SET status = ?, basecamp_due_on = ? WHERE id = ?",
    ).run(status, due, row.id);
    return row;
  };
  const review = make(mine, "internal_review", "2026-12-30"),
    overdue = make(mine, "needs_revisions_internal", "2026-12-01");
  make(other, "internal_review", "2026-12-01");
  make(mine, "approved", "2026-12-01");
  db.prepare("UPDATE campaigns SET internal_review_assignee = 'Kristine Turner' WHERE id IN (?, ?)").run(review.id, overdue.id);
  const items = reviewQueue(
    { role: "forecast", person: "kristine_turner" },
    null,
    new Date("2026-12-20T20:00:00Z"),
  );
  assert.deepEqual(
    items.map((row) => row.id),
    [overdue.id, review.id],
  );
  assert.deepEqual(items.filter(i => i.assignedToMe).map(i => i.id), [review.id]);
  assert.equal(reviewQueue({role:"admin",person:null},null).some(i => i.assignedToMe),false);
  assert.equal(items[0].overdue, true);
  assert.equal(items[1].overdue, false);
  assert.equal(items[0].category, "revision");
  assert.equal(items[1].href, `/review/${review.magic_token}`);
  assert.equal(reviewQueue({ role: "admin", person: null }, null).length, 3);
});
