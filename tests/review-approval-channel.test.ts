import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "os";
import path from "path";
import { approvalActivitySummary } from "../src/lib/activity-copy";

test("internal vs client approval channels", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cd-review-channel-"));
  const originalCwd = process.cwd();
  process.chdir(tmp);

  t.after(() => {
    process.chdir(originalCwd);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const { getDb } = await import("../src/lib/db");
  const campaigns = await import("../src/lib/campaigns");
  const { GET, POST } = await import("../src/app/api/review/[token]/route");

  function campaign() {
    return campaigns.createCampaign({
      title: "Welcome Series",
      clientName: "Vitatherapy",
      htmlContent: "<p>Hello</p>",
    });
  }

  async function postToken(token: string, body: Record<string, unknown>) {
    const req = new Request(`http://localhost/api/review/${token}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return POST(req, { params: Promise.resolve({ token }) });
  }

  async function getToken(token: string) {
    const req = new Request(`http://localhost/api/review/${token}`);
    return GET(req, { params: Promise.resolve({ token }) });
  }

  for (const channel of ["internal", "external"]) {
    await t.test(channel + " feedback requires a name before saving", async () => {
      const c = campaign();
      if (channel === "external") campaigns.markApproved(c.id, "Alex Rose", "internal");
      const token = channel === "internal" ? c.magic_token : c.external_token;
      const pin = { type: "inline", pinX: 0.5, pinY: 0.3, body: "New image" };
      for (const authorName of [undefined, "  ", "Reviewer", "First Last", "A 123", "Pat"]) {
        for (const payload of [pin, { body: "General" }, { body: "Edit", quoteText: "Hello" }]) {
          const res = await postToken(token, { ...payload, authorName });
          assert.equal(res.status, 400);
          assert.match((await res.json()).error, /first and last name/);
        }
      }
      assert.equal(campaigns.listCommentsWithAttachments(c.id).length, 0);
      const res = await postToken(token, { ...pin, authorName: "  Zoë   Lee  " });
      assert.equal(res.status, 201);
      const { comment } = await res.json();
      assert.equal(comment.author_name, "Zoë Lee");
      const reply = { replyTo: comment.id, body: "Thanks" };
      assert.equal((await postToken(token, reply)).status, 400);
      const named = await postToken(token, { ...reply, authorName: "Zoë Lee" });
      assert.equal(named.status, 201);
      assert.equal((await named.json()).reply.author_name, "Zoë Lee");
    });
  }

  await t.test("internal review token records approved_channel internal", async () => {
    const created = campaign();
    const res = await postToken(created.magic_token, {
      markApproved: true,
      approverName: "Morris Kyle",
    });
    assert.equal(res.status, 200);
    const row = campaigns.getCampaignById(created.id)!;
    assert.equal(row.status, "approved");
    assert.equal(row.approved_channel, "internal");
    assert.equal(row.approved_by, "Morris Kyle");
    assert.equal(row.approval_thank_you_due_at, null);
  });

  await t.test("AM approve on one email still records approved internally when all are signed off", async () => {
    const created = campaign();
    const email = campaigns.listEmails(created.id)[0];
    const res = await postToken(created.magic_token, {
      approveEmail: email.id,
      approverName: "Morris Kyle",
    });
    assert.equal(res.status, 200);
    const row = campaigns.getCampaignById(created.id)!;
    assert.equal(row.status, "approved");
    assert.equal(row.approved_channel, "internal");
    assert.equal(row.approval_thank_you_due_at, null);
    assert.equal(campaigns.listEmails(created.id)[0].approved_channel, "internal");
  });

  await t.test("external review token records approved_channel client", async () => {
    const created = campaign();
    getDb()
      .prepare(`UPDATE campaigns SET basecamp_card_id = ? WHERE id = ?`)
      .run("card-1", created.id);
    const res = await postToken(created.external_token, {
      markApproved: true,
      approverName: "Katie Jones",
    });
    assert.equal(res.status, 200);
    const row = campaigns.getCampaignById(created.id)!;
    assert.equal(row.approved_channel, "client");
    assert.equal(row.approved_by, "Katie Jones");
    assert.ok(row.approval_thank_you_due_at, "client approval schedules the thank-you");
  });

  await t.test("activity wording distinguishes internal from client", () => {
    const created = campaign();
    campaigns.markApproved(created.id, "Morris Kyle", "internal");
    const item = campaigns.listActivity().find((row) => row.kind === "approved" && row.id === created.id);
    assert.ok(item);
    assert.equal(item.approved_channel, "internal");
    assert.equal(item.actor, "Morris Kyle");
    assert.equal(
      approvalActivitySummary(item),
      "Morris Kyle approved Welcome Series internally"
    );

    const clientCamp = campaign();
    campaigns.markApproved(clientCamp.id, "Katie Jones", "client");
    const clientItem = campaigns
      .listActivity()
      .find((row) => row.kind === "approved" && row.id === clientCamp.id);
    assert.ok(clientItem);
    assert.equal(
      approvalActivitySummary(clientItem),
      "Vitatherapy approved Welcome Series"
    );
  });

  await t.test("internal markApproved does not schedule the client thank-you", () => {
    const created = campaign();
    getDb()
      .prepare(`UPDATE campaigns SET basecamp_card_id = ? WHERE id = ?`)
      .run("card-2", created.id);
    campaigns.markApproved(created.id, "Morris Kyle", "internal");
    const row = campaigns.getCampaignById(created.id)!;
    assert.equal(row.approved_channel, "internal");
    assert.equal(row.approval_thank_you_due_at, null);
    campaigns.scheduleApprovalThankYou(created.id);
    assert.equal(campaigns.getCampaignById(created.id)!.approval_thank_you_due_at, null);
    assert.equal(campaigns.listDueApprovalThankYous().length, 0);
  });

  async function choices(token:string) {
    const view=await (await getToken(token)).json();
    return view.emails.map((e:{id:string;reviewDigest:string})=>({id:e.id,digest:e.reviewDigest}));
  }

  await t.test("one signature signs only ready campaign items and rejects stale batches atomically",async()=>{
    const c=campaign();
    campaigns.addEmail({campaignId:c.id,title:"Follow-up",htmlContent:"<p>Two</p>"});
    const selected=await choices(c.external_token);
    const sign=(signReview:unknown, approverName="Taylor Green")=>postToken(c.external_token,{signReview,approverName});
    assert.equal((await sign(selected,"Taylor")).status,400);
    assert.equal((await sign([selected[0],{...selected[1],digest:"old"}])).status,409);
    assert.ok(campaigns.listEmails(c.id).every(e=>!e.approved_at));
    getDb().prepare("UPDATE campaign_emails SET scheduled_send_at = ? WHERE id = ?").run("2026-12-18T17:00:00Z",selected[0].id);
    assert.equal((await sign([selected[0]])).status,200);
    assert.deepEqual(campaigns.listEmails(c.id).map(e=>e.approved_by),["Taylor Green",null]);
    assert.notEqual(campaigns.getCampaignById(c.id)?.status,"approved");
    assert.equal((await sign([selected[1]],"Alex Rivera")).status,200);
    assert.deepEqual(campaigns.listEmails(c.id).map(e=>e.approved_by),["Taylor Green","Alex Rivera"]);
  });

  await t.test("automation sign-off requires all items together with no unresolved feedback",async()=>{
    const c=campaigns.createCampaign({presentation:"automation",title:"Welcome",clientName:"Cafe",htmlContent:"<p>Welcome</p>"});
    campaigns.addEmail({campaignId:c.id,title:"Follow-up",htmlContent:"<p>Two</p>",delayMs:86400000});
    const selected=await choices(c.external_token);
    const sign=(signReview:unknown)=>postToken(c.external_token,{signReview,approverName:"Taylor Green"});
    assert.equal((await sign([selected[0]])).status,409);
    const note=await postToken(c.external_token,{emailId:selected[1].id,authorName:"Katie Jones",body:"Change the offer"});
    assert.equal(note.status,201);
    assert.equal((await sign(selected)).status,409);
    assert.ok(campaigns.listEmails(c.id).every(e=>!e.approved_at));
    campaigns.resolveAllComments(c.id);
    assert.equal((await sign(selected)).status,200);
    assert.equal(campaigns.getCampaignById(c.id)?.status,"approved");
  });

  await t.test("client must approve each email even after the whole package was approved internally", async () => {
    const created = campaign();
    campaigns.addEmail({ campaignId: created.id, title: "Follow-up", htmlContent: "<p>Welcome back</p>" });
    campaigns.markApproved(created.id, "Morris Kyle", "internal");
    const items = campaigns.listEmails(created.id);
    assert.equal(items.length, 2);
    const stale = await postToken(created.external_token, {
      approveEmail: items[0].id, approverName: "Katie Jones",
      reviewedSubject: "outdated-subject",
    });
    assert.equal(stale.status, 409);
    for (const [index, item] of items.entries()) {
      const result = await postToken(created.external_token, {
        approveEmail: item.id, reviewedSubject: null,
        approverName: "Katie Jones",
      });
      assert.equal(result.status, 200);
      assert.equal((await result.json()).allApproved, index === 1);
      const view = await (await getToken(created.external_token)).json();
      assert.equal(view.campaign.status, index === 1 ? "approved" : "in_review");
    }
  });

  await t.test("client review stays open after an internal approve", async () => {
    const created = campaign();
    campaigns.markApproved(created.id, "Morris Kyle", "internal");

    const internalGet = await getToken(created.magic_token);
    const internalPayload = await internalGet.json();
    assert.equal(internalPayload.campaign.status, "approved");
    assert.equal(internalPayload.campaign.internally_approved, true);

    const getRes = await getToken(created.external_token);
    assert.equal(getRes.status, 200);
    const payload = await getRes.json();
    assert.equal(payload.campaign.status, "in_review");
    assert.equal(payload.campaign.internally_approved, true);
    assert.equal(payload.campaign.approved_by, null);
    assert.equal(payload.emails[0].approved_at, null);

    const commentRes = await postToken(created.external_token, {
      authorName: "Katie Jones",
      body: "One small change on the headline.",
    });
    assert.equal(commentRes.status, 201);

    const approveRes = await postToken(created.external_token, {
      markApproved: true,
      approverName: "Katie Jones",
    });
    assert.equal(approveRes.status, 200);
    const row = campaigns.getCampaignById(created.id)!;
    assert.equal(row.approved_channel, "client");
    assert.equal(row.approved_by, "Katie Jones");
    assert.equal(campaigns.listEmails(created.id)[0].approved_channel, "client");
  });
});
