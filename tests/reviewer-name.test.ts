import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { feedbackName } from "../src/lib/reviewer-name";

test("feedback requires a name across general, inline, image-only notes and replies", async (t) => {
  const cwd = process.cwd(),
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "cd-review-name-"));
  process.chdir(dir);
  const { closeDbForTests } = await import("../src/lib/db");
  t.after(() => {
    closeDbForTests();
    process.chdir(cwd);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const c = await import("../src/lib/campaigns");
  const { POST } = await import("../src/app/api/review/[token]/route");
  const campaign = c.createCampaign({
    title: "Name test",
    htmlContent: "<p>Hello</p>",
  });
  const token = campaign.magic_token;
  const post = (body: Record<string, unknown>) =>
    POST(
      new Request(`https://example.com/api/review/${token}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ token }) },
    );
  for (const authorName of [
    undefined,
    "",
    "  ",
    "Reviewer",
    "Reviewer Reviewer",
    "Anonymous User",
    "Taylor",
    99,
  ]) {
    assert.equal(feedbackName(authorName), null);
    assert.equal(
      (await post({ authorName, body: "Fix it", type: "general" })).status,
      400,
    );
    assert.equal(
      (
        await post({
          authorName,
          body: "Fix it",
          type: "inline",
          pinX: 0.5,
          pinY: 0.5,
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await post({
          authorName,
          images: [{ mime: "image/png", dataBase64: "aGk=" }],
        })
      ).status,
      400,
    );
  }
  assert.equal(c.listCommentsWithAttachments(campaign.id).length, 0);
  const good = await post({
    authorName: "  Taylor   Green  ",
    body: "Please revise this",
  });
  assert.equal(good.status, 201);
  const comment = c.listCommentsWithAttachments(campaign.id)[0];
  assert.equal(comment.author_name, "Taylor Green");
  assert.equal(
    (await post({ replyTo: comment.id, body: "Another detail" })).status,
    400,
  );
  assert.equal(
    (
      await post({
        replyTo: comment.id,
        body: "Another detail",
        authorName: "Alex Rivera",
      })
    ).status,
    201,
  );
  assert.equal(
    c.listCommentsWithAttachments(campaign.id)[0].replies[0].author_name,
    "Alex Rivera",
  );
});
