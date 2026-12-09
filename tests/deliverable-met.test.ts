import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { countsAsDeliverableMet } from "../src/lib/deliverable-met";
import { buildMonthDesk } from "../src/lib/campaign-month-desk";

const NOW = new Date("2026-10-27T17:00:00.000Z");

test("sent for approval counts, revisions still count, draft and cancelled do not", () => {
  assert.equal(countsAsDeliverableMet({ status: "in_review" }), true);
  assert.equal(countsAsDeliverableMet({ status: "needs_changes" }), true);
  assert.equal(countsAsDeliverableMet({ status: "approved", approvedChannel: "client" }), true);
  assert.equal(countsAsDeliverableMet({ status: "scheduled" }), true);
  assert.equal(countsAsDeliverableMet({ status: "sent" }), true);
  assert.equal(countsAsDeliverableMet({ status: "live" }), true);
  assert.equal(countsAsDeliverableMet({ status: "completed" }), true);
  assert.equal(countsAsDeliverableMet({ status: "sent_for_approval" }), true);
  assert.equal(countsAsDeliverableMet({ status: "shared" }), true);

  assert.equal(countsAsDeliverableMet({ status: "draft" }), false);
  assert.equal(countsAsDeliverableMet({ status: "internal_review" }), false);
  assert.equal(countsAsDeliverableMet({ status: "needs_revisions_internal" }), false);
  assert.equal(countsAsDeliverableMet({ status: "revisions_made" }), false);
  assert.equal(
    countsAsDeliverableMet({ status: "approved", approvedChannel: "internal" }),
    false
  );

  const sentAt = "2026-10-03T15:00:00.000Z";
  assert.equal(
    countsAsDeliverableMet({ status: "needs_revisions_internal", sentForApprovalAt: sentAt }),
    true
  );
  assert.equal(countsAsDeliverableMet({ status: "draft", sentForApprovalAt: sentAt }), true);
  assert.equal(
    countsAsDeliverableMet({ status: "internal_review", sentForApprovalAt: sentAt }),
    true
  );

  assert.equal(
    countsAsDeliverableMet({ status: "in_review", sentForApprovalAt: sentAt, cancelled: true }),
    false
  );
  assert.equal(
    countsAsDeliverableMet({ status: "sent", sentForApprovalAt: sentAt, cancelled: true }),
    false
  );
  assert.equal(countsAsDeliverableMet({ status: "canceled", sentForApprovalAt: sentAt }), false);
  assert.equal(countsAsDeliverableMet({ status: "cancelled", sentForApprovalAt: sentAt }), false);
});

test("the month desk counts a sent-for-approval email in its own month", () => {
  const desk = buildMonthDesk({
    now: NOW,
    includeEmptyClients: true,
    clients: [{ id: "harbor", name: "Harbor & Co", active: true, monthly_email_quota: 2 }],
    campaigns: [
      {
        id: "sent",
        title: "October ask",
        client_id: "harbor",
        client_name: "Harbor & Co",
        status: "in_review",
        board_period: "2026-10",
        created_at: "2026-10-02T18:00:00.000Z",
      },
      {
        id: "revised",
        title: "October revision",
        client_id: "harbor",
        client_name: "Harbor & Co",
        status: "needs_revisions_internal",
        sent_for_approval_at: "2026-10-04T18:00:00.000Z",
        board_period: "2026-10",
        created_at: "2026-10-02T18:00:00.000Z",
      },
      {
        id: "draft",
        title: "Still internal",
        client_id: "harbor",
        client_name: "Harbor & Co",
        status: "internal_review",
        board_period: "2026-10",
        created_at: "2026-10-02T18:00:00.000Z",
      },
      {
        id: "pulled",
        title: "Cancelled send",
        client_id: "harbor",
        client_name: "Harbor & Co",
        status: "in_review",
        sent_for_approval_at: "2026-10-05T18:00:00.000Z",
        archived_at: "2026-10-06T18:00:00.000Z",
        board_period: "2026-10",
        created_at: "2026-10-02T18:00:00.000Z",
      },
      {
        id: "next",
        title: "November ask",
        client_id: "harbor",
        client_name: "Harbor & Co",
        status: "in_review",
        board_period: "2026-11",
        created_at: "2026-10-02T18:00:00.000Z",
      },
    ],
  });

  const harbor = desk.clients.find((client) => client.id === "harbor");
  assert.ok(harbor);
  assert.equal(harbor.thisMonth.done, 2);
  assert.equal(harbor.thisMonth.tone, "complete");
  assert.equal(harbor.nextMonth.done, 1);
  const october = harbor.months.find((month) => month.period === "2026-10");
  assert.ok(october);
  assert.equal(october.done, 2);
});

test("the board and the approval stamp follow the same rule", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cd-delivered-"));
  const originalCwd = process.cwd();
  process.chdir(tmp);

  const board = await import("../src/lib/lifecycle-board");
  const campaigns = await import("../src/lib/campaigns");
  const { getDb, nowIso } = await import("../src/lib/db");
  const { backfillDeliverableMetStamps } = await import("../src/lib/deliverable-met");

  t.after(() => {
    process.chdir(originalCwd);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const now = nowIso();
  const db = getDb();
  db.prepare(
    `INSERT INTO rev_clients (id, name, active, monthly_email_quota, created_at, updated_at)
     VALUES (?, ?, 1, ?, ?, ?)`
  ).run("cl_rule", "Rule Co", 4, now, now);

  const period = board.currentPeriod();
  assert.equal(board.addBoardCard("cl_rule", period), true);

  const draft = campaigns.createCampaign({
    title: "Still drafting",
    clientName: "Rule Co",
    clientId: "cl_rule",
    htmlContent: "<p>Hi</p>",
  });
  const internal = campaigns.createCampaign({
    title: "With Cassidy",
    clientName: "Rule Co",
    clientId: "cl_rule",
    htmlContent: "<p>Hi</p>",
  });
  const asked = campaigns.createCampaign({
    title: "With the client",
    clientName: "Rule Co",
    clientId: "cl_rule",
    htmlContent: "<p>Hi</p>",
  });
  const revised = campaigns.createCampaign({
    title: "Notes came back",
    clientName: "Rule Co",
    clientId: "cl_rule",
    htmlContent: "<p>Hi</p>",
  });
  const dropped = campaigns.createCampaign({
    title: "We pulled it",
    clientName: "Rule Co",
    clientId: "cl_rule",
    htmlContent: "<p>Hi</p>",
  });

  const stamp = `${period}-04T15:00:00.000Z`;
  db.prepare(
    `UPDATE campaigns SET board_period = ?, created_at = ? WHERE client_id = ?`
  ).run(period, `${period}-10T18:00:00.000Z`, "cl_rule");
  db.prepare(`UPDATE campaigns SET status = 'draft' WHERE id = ?`).run(draft.id);
  db.prepare(`UPDATE campaigns SET status = 'internal_review' WHERE id = ?`).run(internal.id);
  db.prepare(
    `UPDATE campaigns SET status = 'in_review', basecamp_approval_sent_at = NULL WHERE id = ?`
  ).run(asked.id);
  db.prepare(
    `UPDATE campaigns SET status = 'needs_revisions_internal', basecamp_approval_sent_at = ? WHERE id = ?`
  ).run(stamp, revised.id);
  db.prepare(
    `UPDATE campaigns SET status = 'in_review', basecamp_approval_sent_at = ?, archived_at = ? WHERE id = ?`
  ).run(stamp, now, dropped.id);

  const card = () => board.listBoardCards(period).find((row) => row.clientId === "cl_rule");
  const titles = () => (card()?.campaigns || []).map((row) => row.title).sort();

  assert.deepEqual(titles(), ["Notes came back", "With the client"]);
  assert.equal(card()?.delivered, 2);
  assert.equal(card()?.campaigns.every((row) => row.delivered), true);

  const stamped = campaigns.applyOperatorCampaignStatus(draft.id, "in_review");
  assert.ok(stamped);
  assert.ok(stamped.basecamp_approval_sent_at);
  const firstStamp = stamped.basecamp_approval_sent_at;
  const revisedAgain = campaigns.applyOperatorCampaignStatus(draft.id, "needs_revisions_internal");
  assert.equal(revisedAgain?.status, "needs_revisions_internal");
  assert.equal(revisedAgain?.basecamp_approval_sent_at, firstStamp);
  assert.equal(card()?.delivered, 3);

  db.prepare(`UPDATE campaigns SET basecamp_approval_sent_at = NULL, status = 'in_review' WHERE id = ?`).run(
    asked.id
  );
  backfillDeliverableMetStamps(db);
  const filled = db
    .prepare(`SELECT basecamp_approval_sent_at FROM campaigns WHERE id = ?`)
    .get(asked.id) as { basecamp_approval_sent_at: string | null };
  assert.ok(filled.basecamp_approval_sent_at);

  const internalOnly = campaigns.createCampaign({
    title: "Approved inside",
    clientName: "Rule Co",
    clientId: "cl_rule",
    htmlContent: "<p>Hi</p>",
  });
  db.prepare(
    `UPDATE campaigns SET status = 'approved', approved_channel = 'internal', basecamp_approval_sent_at = NULL, board_period = ? WHERE id = ?`
  ).run(period, internalOnly.id);
  backfillDeliverableMetStamps(db);
  const stillOpen = db
    .prepare(`SELECT basecamp_approval_sent_at FROM campaigns WHERE id = ?`)
    .get(internalOnly.id) as { basecamp_approval_sent_at: string | null };
  assert.equal(stillOpen.basecamp_approval_sent_at, null);
  assert.equal(card()?.campaigns.some((row) => row.title === "Approved inside"), false);
});
