import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";

test("Kristine edits The Lab and completes revisions with her own login, without editing other accounts", async (t) => {
  Object.assign(globalThis, { AsyncLocalStorage });
  const cwd = process.cwd(),
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "cd-kristine-edit-"));
  process.chdir(dir);
  const { getDb, closeDbForTests } = await import("../src/lib/db");
  t.after(() => {
    closeDbForTests();
    process.chdir(cwd);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const { NextRequest } = await import("next/server");
  const { workAsyncStorage } = await import(
    "next/dist/server/app-render/work-async-storage.external"
  );
  const { workUnitAsyncStorage } = await import(
    "next/dist/server/app-render/work-unit-async-storage.external"
  );
  const { createRequestStoreForAPI } = await import(
    "next/dist/server/async-storage/request-store"
  );
  const access = await import("../src/lib/access");
  const auth = await import("../src/lib/auth");
  const users = await import("../src/lib/users");
  const campaigns = await import("../src/lib/campaigns");
  const { createRevClient } = await import("../src/lib/revenue");
  const emailRoute = await import("../src/app/api/campaigns/[id]/emails/route");
  const campaignRoute = await import("../src/app/api/campaigns/[id]/route");
  const commentRoute = await import(
    "../src/app/api/campaigns/[id]/comments/route"
  );
  const aiRoute = await import("../src/app/api/campaigns/[id]/ai-revise/route");
  const createRoute = await import("../src/app/api/campaigns/route");
  const db = getDb();
  const lab = createRevClient({ name: "The Lab", businessModel: "b2b" });
  const other = createRevClient({
    name: "Michael account",
    businessModel: "b2b",
  });
  db.prepare(
    "UPDATE rev_clients SET email_owner = 'kristine_turner' WHERE id = ?",
  ).run(lab.id);
  db.prepare("UPDATE rev_clients SET email_owner = 'michael' WHERE id = ?").run(
    other.id,
  );
  const make = (client: typeof lab) =>
    campaigns.createCampaign({
      title: client.name,
      clientId: client.id,
      clientName: client.name,
      htmlContent: "<p>Original</p>",
    });
  const own = make(lab),
    foreign = make(other);
  const ownEmail = campaigns.listEmails(own.id)[0],
    foreignEmail = campaigns.listEmails(foreign.id)[0];
  const ownComment = campaigns.addComment({
    campaignId: own.id,
    authorName: "Alex Rivera",
    body: "Change headline",
    type: "general",
  });
  const foreignComment = campaigns.addComment({
    campaignId: foreign.id,
    authorName: "Taylor Green",
    body: "Private changes",
    type: "general",
  });
  const who = access.subjectFor("kristine_turner");
  assert.equal(users.getUser("kristine_turner")?.role, "forecast");
  assert.equal(access.allows(who, "tool.campaign_edit"), true);
  assert.equal(access.allows(who, "tool.ai_revise"), true);
  assert.equal(access.allows(who, "tool.accounts"), false);
  assert.equal(access.allows(who, "tool.client_edit"), false);
  assert.equal(
    users.setPassword("kristine_turner", "violet-Orchard-Sunday-57!").ok,
    true,
  );
  const req = new NextRequest("https://example.com/api/test", {
    method: "POST",
  });
  const store = createRequestStoreForAPI(
    req,
    { pathname: "/api/test", search: "" },
    { tags: [], expirationsByCacheKind: new Map() },
    undefined,
    undefined,
  );
  type WorkStore = NonNullable<ReturnType<typeof workAsyncStorage.getStore>>;
  await workAsyncStorage.run(
    { route: "/api/test", isStaticGeneration: false } as WorkStore,
    () =>
      workUnitAsyncStorage.run(store, async () => {
        assert.equal(
          (await auth.login("kristine_turner", "violet-Orchard-Sunday-57!")).ok,
          true,
        );
        assert.equal((await auth.getSession())?.person, "kristine_turner");
        assert.equal(await auth.isOwner(), false);
        const queued = campaigns.createCampaign({ title: "Another Lab review", clientId: lab.id, clientName: lab.name, htmlContent: "<p>Next review</p>" });
        campaigns.updateCampaign(queued.id, { status: "internal_review" });
        campaigns.updateCampaign(foreign.id, { status: "internal_review" });
        const queueRoute = await import("../src/app/api/reviews/queue/route");
        const queueResponse = await queueRoute.GET();
        assert.equal(queueResponse.status, 200);
        const queue = await queueResponse.json();
        assert.equal(queue.viewer, "kristine_turner");
        assert.ok(queue.items.some((row: { id: string }) => row.id === queued.id));
        assert.ok(!queue.items.some((row: { id: string }) => row.id === foreign.id));

        const send = (body: Record<string, unknown>) =>
          new Request("https://example.com/api/test", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          });
        const params = (id: string) => ({ params: Promise.resolve({ id }) });
        assert.equal(
          (
            await emailRoute.PATCH(
              send({
                emailId: ownEmail.id,
                htmlContent: "<p>Fixed for The Lab</p>",
              }),
              params(own.id),
            )
          ).status,
          200,
        );
        assert.equal(
          campaigns.getEmailById(ownEmail.id)?.html_content,
          "<p>Fixed for The Lab</p>",
        );
        assert.equal(
          (
            await emailRoute.PATCH(
              send({ emailId: foreignEmail.id, htmlContent: "Wrong account" }),
              params(foreign.id),
            )
          ).status,
          404,
        );
        assert.equal(
          campaigns.getEmailById(foreignEmail.id)?.html_content,
          "<p>Original</p>",
        );
        assert.equal(
          (
            await commentRoute.PATCH(
              send({ commentId: foreignComment.id, resolved: true }),
              params(own.id),
            )
          ).status,
          404,
        );
        assert.equal(campaigns.getCommentById(foreignComment.id)?.resolved, 0);
        assert.equal(
          (
            await commentRoute.PATCH(
              send({ commentId: ownComment.id, resolved: true }),
              params(own.id),
            )
          ).status,
          200,
        );
        assert.equal(campaigns.getCommentById(ownComment.id)?.resolved, 1);
        assert.equal(
          (
            await commentRoute.POST(
              send({
                commentId: ownComment.id,
                body: "Fixed",
                authorName: "Michael",
              }),
              params(own.id),
            )
          ).status,
          201,
        );
        assert.equal(
          campaigns.listCommentsWithAttachments(own.id)[0].replies[0]
            .author_name,
          "Kristine Turner",
        );
        assert.equal(
          (
            await aiRoute.POST(
              send({
                apply: true,
                emailId: ownEmail.id,
                revisedHtml: "<p>Revised</p>",
              }),
              params(own.id),
            )
          ).status,
          200,
        );
        assert.equal(
          (
            await aiRoute.POST(
              send({
                apply: true,
                emailId: foreignEmail.id,
                revisedHtml: "Wrong",
              }),
              params(foreign.id),
            )
          ).status,
          404,
        );
        campaigns.updateCampaign(own.id, {
          status: "needs_revisions_internal",
        });
        assert.equal(
          (
            await campaignRoute.PATCH(
              send({ markRevisionDone: true }),
              params(own.id),
            )
          ).status,
          200,
        );
        assert.equal(
          campaigns.getCampaignById(own.id)?.status,
          "revisions_made",
        );
        assert.equal(
          (
            await campaignRoute.PATCH(
              send({ markRevisionDone: true }),
              params(foreign.id),
            )
          ).status,
          404,
        );
        assert.equal(
          (
            await campaignRoute.PATCH(
              send({ clientId: other.id }),
              params(own.id),
            )
          ).status,
          403,
        );
        assert.equal(
          (
            await createRoute.POST(
              send({
                title: "Foreign",
                clientId: other.id,
                htmlContent: "<p>No</p>",
              }),
            )
          ).status,
          403,
        );
        assert.equal(
          (
            await commentRoute.DELETE(
              send({ commentId: ownComment.id }),
              params(own.id),
            )
          ).status,
          401,
        );
      }),
  );
  const { grantKristineCampaignEditing } = await import(
    "../src/lib/campaign-editor-access-migration"
  );
  db.prepare(
    "DELETE FROM app_settings WHERE key = 'kristine_assigned_campaign_editing_v1'",
  ).run();
  access.setOverride("kristine_turner", "tool.campaign_edit", false, "michael");
  grantKristineCampaignEditing(db);
  assert.equal(access.allows(who, "tool.campaign_edit"), true);
  access.setOverride("kristine_turner", "tool.campaign_edit", false, "michael");
  grantKristineCampaignEditing(db);
  assert.equal(
    access.allows(who, "tool.campaign_edit"),
    false,
    "Later owner changes must persist",
  );
});
