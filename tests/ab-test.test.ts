import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type Database from "better-sqlite3";
import {
  abVersionLines,
  clientReviewBlockMessage,
  clientReviewVariantFields,
  emailPushJobs,
} from "../src/lib/ab-test";
import { clientApprovalMessageText } from "../src/lib/client-approval";
import { internalReviewTodoMessageText } from "../src/lib/internal-review";

function columnNames(db: Database.Database, table: string): string[] {
  return (
    db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>
  ).map((col) => col.name);
}

function indexNames(db: Database.Database): string[] {
  return (
    db.prepare(`SELECT name FROM sqlite_master WHERE type = 'index'`).all() as Array<{
      name: string;
    }>
  ).map((row) => row.name);
}

function stripAbMigration(db: Database.Database) {
  db.exec(`DROP INDEX IF EXISTS idx_comments_campaign_email_variant`);
  db.exec(`DROP INDEX IF EXISTS idx_versions_campaign_email_variant`);
  if (columnNames(db, "comments").includes("variant")) {
    db.exec(`ALTER TABLE comments DROP COLUMN variant`);
  }
  if (columnNames(db, "campaign_versions").includes("variant")) {
    db.exec(`ALTER TABLE campaign_versions DROP COLUMN variant`);
  }
  if (columnNames(db, "campaign_emails").includes("ab_split_pct")) {
    db.exec(`ALTER TABLE campaign_emails DROP COLUMN ab_split_pct`);
  }
  if (columnNames(db, "campaign_emails").includes("ab_winning_metric")) {
    db.exec(`ALTER TABLE campaign_emails DROP COLUMN ab_winning_metric`);
  }
}

async function withTempDb<T>(prefix: string, run: () => Promise<T>): Promise<T> {
  const originalCwd = process.cwd();
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  process.chdir(tmp);
  const { closeDbForTests } = await import("../src/lib/db");
  closeDbForTests();
  try {
    return await run();
  } finally {
    closeDbForTests();
    process.chdir(originalCwd);
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

test("existing database gains A/B columns and backfills Version B revisions", async () => {
  await withTempDb("cd-ab-mig-", async () => {
    const { getDb } = await import("../src/lib/db");
    const campaigns = await import("../src/lib/campaigns");
    const campaign = campaigns.createCampaign({
      title: "December",
      clientName: "Northwind",
      htmlContent: "<p>Version A image</p>",
    });
    const email = campaigns.listEmails(campaign.id)[0];
    campaigns.updateEmail(email.id, {
      htmlContent: "<p>Version A revised</p>",
      versionNote: "HTML updated",
    });
    campaigns.updateEmail(email.id, {
      htmlContentB: "<p>Plain text version</p>",
      abHypothesis: "Plain text gets more clicks",
    });
    campaigns.addComment({
      campaignId: campaign.id,
      emailId: email.id,
      body: "Looks good",
      type: "general",
    });

    const db = getDb();
    const titleBefore = (
      db.prepare(`SELECT title FROM campaign_emails WHERE id = ?`).get(email.id) as {
        title: string;
      }
    ).title;
    const bHtml = (
      db.prepare(`SELECT html_content_b FROM campaign_emails WHERE id = ?`).get(email.id) as {
        html_content_b: string;
      }
    ).html_content_b;
    stripAbMigration(db);
    assert.equal(columnNames(db, "comments").includes("variant"), false);
    assert.equal(columnNames(db, "campaign_versions").includes("variant"), false);
    assert.equal(columnNames(db, "campaign_emails").includes("ab_split_pct"), false);
    db.prepare(
      `INSERT INTO campaign_versions
        (id, campaign_id, email_id, html_content, note, created_at)
       VALUES (?, ?, ?, ?, 'Version B updated', ?)`
    ).run("legacy-b", campaign.id, email.id, "<p>older B</p>", "2026-01-02T00:00:00.000Z");
    db.prepare(
      `INSERT INTO comments
        (id, campaign_id, email_id, author_name, body, type, resolved, channel, created_at)
       VALUES (?, ?, ?, 'Alex', 'Legacy note', 'general', 0, 'internal', ?)`
    ).run("legacy-c", campaign.id, email.id, "2026-01-02T00:00:00.000Z");

    const { closeDbForTests } = await import("../src/lib/db");
    closeDbForTests();
    const upgraded = getDb();

    assert.ok(columnNames(upgraded, "comments").includes("variant"));
    assert.ok(columnNames(upgraded, "campaign_versions").includes("variant"));
    assert.ok(columnNames(upgraded, "campaign_emails").includes("ab_split_pct"));
    assert.ok(columnNames(upgraded, "campaign_emails").includes("ab_winning_metric"));
    const indexes = indexNames(upgraded);
    assert.ok(indexes.includes("idx_comments_campaign_email_variant"));
    assert.ok(indexes.includes("idx_versions_campaign_email_variant"));

    const versions = upgraded
      .prepare(
        `SELECT note, variant FROM campaign_versions WHERE campaign_id = ? ORDER BY note`
      )
      .all(campaign.id) as Array<{ note: string; variant: string }>;
    const byNote = new Map(versions.map((row) => [row.note, row.variant]));
    assert.equal(byNote.get("Version B updated"), "b");
    assert.equal(byNote.get("HTML updated"), "a");
    assert.equal(byNote.get("Initial upload"), "a");

    const legacyComment = upgraded
      .prepare(`SELECT variant FROM comments WHERE id = ?`)
      .get("legacy-c") as { variant: string };
    assert.equal(legacyComment.variant, "a");

    const emailRow = upgraded
      .prepare(
        `SELECT title, html_content_b, ab_split_pct, ab_winning_metric
           FROM campaign_emails WHERE id = ?`
      )
      .get(email.id) as {
      title: string;
      html_content_b: string;
      ab_split_pct: number | null;
      ab_winning_metric: string;
    };
    assert.equal(emailRow.title, titleBefore);
    assert.equal(emailRow.html_content_b, bHtml);
    assert.equal(emailRow.ab_split_pct, null);
    assert.equal(emailRow.ab_winning_metric, "clicks");

    closeDbForTests();
    const again = getDb();
    assert.equal(
      (
        again.prepare(`SELECT variant FROM campaign_versions WHERE id = ?`).get("legacy-b") as {
          variant: string;
        }
      ).variant,
      "b"
    );
  });
});

test("comments and revisions stay on the version they were left on", async () => {
  await withTempDb("cd-ab-comments-", async () => {
    const campaigns = await import("../src/lib/campaigns");
    const campaign = campaigns.createCampaign({
      title: "December",
      htmlContent: "<p>Image version</p>",
    });
    const email = campaigns.listEmails(campaign.id)[0];
    const plain = campaigns.addEmail({
      campaignId: campaign.id,
      title: "Plain offer",
      htmlContent: "<p>Just the offer</p>",
    });
    assert.ok(plain);

    campaigns.addComment({
      campaignId: campaign.id,
      emailId: email.id,
      body: "Crop the hero",
      type: "inline",
      pinX: 20,
      pinY: 30,
      variant: "a",
    });
    campaigns.addComment({
      campaignId: campaign.id,
      emailId: email.id,
      body: "Lead with the offer",
      type: "inline",
      pinX: 40,
      pinY: 50,
      variant: "b",
    });
    campaigns.addComment({
      campaignId: campaign.id,
      emailId: plain.id,
      body: "Shorter",
      type: "general",
    });

    const aPins = campaigns.listComments(campaign.id, email.id, undefined, "a");
    const bPins = campaigns.listComments(campaign.id, email.id, undefined, "b");
    assert.equal(aPins.length, 1);
    assert.equal(aPins[0].body, "Crop the hero");
    assert.equal(aPins[0].pin_x, 20);
    assert.equal(aPins[0].variant, "a");
    assert.equal(bPins.length, 1);
    assert.equal(bPins[0].body, "Lead with the offer");
    assert.equal(bPins[0].pin_y, 50);
    assert.equal(bPins[0].variant, "b");
    assert.equal(campaigns.countOpenComments(campaign.id, email.id, undefined, "a"), 1);
    assert.equal(campaigns.countOpenComments(campaign.id, email.id, undefined, "b"), 1);
    assert.equal(campaigns.countOpenComments(campaign.id, email.id), 2);

    const plainComments = campaigns.listComments(campaign.id, plain.id);
    assert.equal(plainComments.length, 1);
    assert.equal(plainComments[0].variant, "a");
    assert.equal(
      campaigns.listComments(campaign.id, plain.id, undefined, "b").length,
      0
    );

    campaigns.updateEmail(email.id, {
      htmlContent: "<p>Image version 2</p>",
      htmlContentB: "<p>Plain text</p>",
      abHypothesis: "Plain text wins on clicks",
      versionNote: "Manual revision",
    });
    const versions = campaigns.listVersions(campaign.id).filter((v) => v.email_id === email.id);
    const aHistory = versions.filter((v) => v.variant === "a");
    const bHistory = versions.filter((v) => v.variant === "b");
    assert.ok(aHistory.some((v) => v.html_content.includes("Image version 2")));
    assert.ok(bHistory.some((v) => v.html_content.includes("Plain text")));
    assert.equal(
      aHistory.some((v) => v.html_content.includes("Plain text")),
      false
    );
  });
});

test("client review payload includes B, and the link stays blocked until B has content", async () => {
  await withTempDb("cd-ab-review-", async () => {
    const campaigns = await import("../src/lib/campaigns");
    const blocked = campaigns.createCampaign({
      title: "December blocked",
      htmlContent: "<p>Image</p>",
    });
    const blockedEmail = campaigns.listEmails(blocked.id)[0];
    campaigns.updateEmail(blockedEmail.id, {
      abHypothesis: "Plain text will get more clicks",
    });
    const blockedReason = clientReviewBlockMessage(campaigns.listEmails(blocked.id));
    assert.match(blockedReason || "", /Version B has no content yet/);
    assert.match(blockedReason || "", /client review link/);

    const ready = campaigns.createCampaign({
      title: "December",
      htmlContent: "<h1>See the lights</h1>",
    });
    const email = campaigns.listEmails(ready.id)[0];
    campaigns.updateEmail(email.id, {
      htmlContentB: "<p>The lights are up this weekend.</p>",
      abHypothesis: "Plain text gets more clicks than the image.",
      abSplitPct: 50,
      abWinningMetric: "clicks",
    });
    campaigns.addComment({
      campaignId: ready.id,
      emailId: email.id,
      body: "On the image",
      type: "inline",
      pinX: 10,
      pinY: 10,
      variant: "a",
      channel: "external",
    });
    campaigns.addComment({
      campaignId: ready.id,
      emailId: email.id,
      body: "On the plain text",
      type: "inline",
      pinX: 12,
      pinY: 80,
      variant: "b",
      channel: "external",
    });

    const stored = campaigns.getEmailById(email.id)!;
    const fields = clientReviewVariantFields(stored);
    assert.equal(fields.ab_test, true);
    assert.equal(fields.html_content_b, "<p>The lights are up this weekend.</p>");
    assert.match(fields.ab_hypothesis, /Plain text gets more clicks/);
    assert.match(fields.ab_split_note, /50% \/ 50% split/);
    assert.match(fields.ab_split_note, /clicks/);
    assert.equal(clientReviewBlockMessage(campaigns.listEmails(ready.id)), null);

    const plain = campaigns.addEmail({
      campaignId: ready.id,
      title: "Not a test",
      htmlContent: "<p>Hello</p>",
    })!;
    const plainFields = clientReviewVariantFields(campaigns.getEmailById(plain.id)!);
    assert.equal(plainFields.ab_test, false);
    assert.equal(plainFields.ab_split_note, "");
    assert.equal(plainFields.html_content_b, "");

    const { GET } = await import("../src/app/api/review/[token]/route");
    const res = await GET(new Request("http://localhost/api/review/x"), {
      params: Promise.resolve({ token: ready.external_token }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    const sent = body.emails.find((row: { id: string }) => row.id === email.id);
    assert.equal(sent.html_content_b, "<p>The lights are up this weekend.</p>");
    assert.match(sent.ab_hypothesis, /Plain text/);
    assert.match(sent.ab_split_note, /50%/);
    assert.equal(sent.ab_test, true);
    assert.equal(body.comments.length, 2);
    assert.deepEqual(
      body.comments.map((c: { variant: string }) => c.variant).sort(),
      ["a", "b"]
    );

    const onlyB = await GET(new Request("http://localhost/api/review/x?variant=b"), {
      params: Promise.resolve({ token: ready.external_token }),
    });
    const onlyBBody = await onlyB.json();
    assert.equal(onlyBBody.comments.length, 1);
    assert.equal(onlyBBody.comments[0].body, "On the plain text");
    assert.equal(onlyBBody.comments[0].variant, "b");

    const blockedRes = await GET(new Request("http://localhost/api/review/blocked"), {
      params: Promise.resolve({ token: blocked.external_token }),
    });
    assert.equal(blockedRes.status, 409);
    const blockedBody = await blockedRes.json();
    assert.match(blockedBody.error, /Version B has no content yet/);

    const internal = await GET(new Request("http://localhost/api/review/internal"), {
      params: Promise.resolve({ token: blocked.magic_token }),
    });
    assert.equal(internal.status, 200);
  });
});

test("pushing an email with Version B also pushes a B template", () => {
  const jobs = emailPushJobs({
    campaignTitle: "December",
    email: {
      id: "em1",
      title: "Lights",
      html_content: "<h1>Image</h1>",
      html_content_b: "<p>Plain text</p>",
      kind: "email",
      body_format: "html",
      subjects: [{ id: "s1", subject: "The lights are up" }],
      chosen_subject_id: "s1",
    },
  });
  assert.equal(jobs.length, 2);
  assert.equal(jobs[0].name, "December - Lights");
  assert.equal(jobs[0].html, "<h1>Image</h1>");
  assert.equal(jobs[0].subject, "The lights are up");
  assert.equal(jobs[1].variant, "b");
  assert.equal(jobs[1].name, "December - Lights - B");
  assert.equal(jobs[1].html, "<p>Plain text</p>");
  assert.equal(jobs[1].subject, "The lights are up");

  const single = emailPushJobs({
    campaignTitle: "December",
    email: {
      id: "em2",
      title: "One version",
      html_content: "<p>Only A</p>",
      html_content_b: "",
      kind: "email",
      body_format: "html",
    },
  });
  assert.equal(single.length, 1);
  assert.equal(single[0].name, "December - One version");
});

test("approval notes name Version A and B only for A/B emails", () => {
  const titles = ["December lights"];
  assert.deepEqual(abVersionLines(titles), ["December lights includes Version A and B."]);
  const approval = clientApprovalMessageText({
    clientContactName: "Katie Jones",
    campaignTitle: "December",
    previewUrl: "https://example.test/review/abc",
    abEmailTitles: titles,
  });
  assert.match(approval, /December lights includes Version A and B/);
  const plain = clientApprovalMessageText({
    clientContactName: "Katie Jones",
    campaignTitle: "December",
    previewUrl: "https://example.test/review/abc",
  });
  assert.doesNotMatch(plain, /includes Version A and B/);

  const todo = internalReviewTodoMessageText({
    reviewerName: "Cassidy Merideth",
    reviewUrl: "https://example.test/review/internal",
    abEmailTitles: titles,
  });
  assert.match(todo, /December lights includes Version A and B/);
  const plainTodo = internalReviewTodoMessageText({
    reviewerName: "Cassidy Merideth",
    reviewUrl: "https://example.test/review/internal",
  });
  assert.doesNotMatch(plainTodo, /includes Version A and B/);
});

test("a hypothesis or a started B blocks the client link until Version B has content", () => {
  assert.equal(
    clientReviewBlockMessage([
      { id: "1", title: "Welcome", html_content_b: "", ab_hypothesis: "" },
    ]),
    null
  );
  assert.match(
    clientReviewBlockMessage([
      {
        id: "1",
        title: "Welcome",
        html_content_b: "   ",
        ab_hypothesis: "Shorter subject wins",
      },
    ]) || "",
    /Welcome is an A\/B test/
  );
  assert.equal(
    clientReviewBlockMessage([
      {
        id: "1",
        title: "Welcome",
        html_content_b: "<p>Hi</p>",
        ab_hypothesis: "Shorter subject wins",
      },
    ]),
    null
  );
  assert.match(
    clientReviewBlockMessage(
      [{ id: "1", title: "Welcome", html_content_b: "", ab_hypothesis: "" }],
      new Set(["1"])
    ) || "",
    /Version B has no content yet/
  );
});
