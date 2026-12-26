import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

test("consecutive internal pins return saved comments and current campaign state", async (t) => {
  const cwd = process.cwd(),
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "cd-pins-"));
  process.chdir(dir);
  const { closeDbForTests } = await import("../src/lib/db");
  t.after(() => {
    closeDbForTests();
    process.chdir(cwd);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const c = await import("../src/lib/campaigns");
  const { POST, GET } = await import("../src/app/api/review/[token]/route");
  const campaign = c.createCampaign({
    title: "Internal pins",
    htmlContent: "<p>Pin here</p>",
  });
  c.updateCampaign(campaign.id, { status: "internal_review" });
  const token = campaign.magic_token,
    params = { params: Promise.resolve({ token }) };
  const notes = [];
  for (let i = 0; i < 3; i++) {
    const response = await POST(
      new Request(`https://example.com/api/review/${token}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          authorName: "Taylor Green",
          type: "inline",
          body: `Note ${i + 1}`,
          pinX: 20 + i * 10,
          pinY: 30 + i * 10,
        }),
      }),
      params,
    );
    assert.equal(response.status, 201);
    const saved = await response.json();
    assert.equal(saved.comment.body, `Note ${i + 1}`);
    assert.equal(saved.comment.pin_x, 20 + i * 10);
    assert.equal(saved.comment.pin_y, 30 + i * 10);
    assert.equal(saved.campaign.id, campaign.id);
    assert.equal(saved.campaign.status, "needs_revisions_internal");
    notes.push(saved.comment.id);
  }
  const review = await GET(
    new Request(`https://example.com/api/review/${token}`),
    params,
  );
  const body = await review.json();
  assert.deepEqual(
    body.comments.map((note: { id: string }) => note.id),
    notes,
  );
  assert.equal(new Set(notes).size, 3);
});
