import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { IntelligenceActor } from "../src/lib/lifecycle-intelligence";

test("knowledge workspaces enforce scope, evidence, versioning and revocable bot identities", async (t) => {
  const cwd = process.cwd(),
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "cd-intelligence-"));
  process.chdir(dir);
  const { closeDbForTests, getDb } = await import("../src/lib/db");
  t.after(() => {
    closeDbForTests();
    process.chdir(cwd);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const k = await import("../src/lib/lifecycle-intelligence");
  const { createRevClient } = await import("../src/lib/revenue");
  const mine = createRevClient({ name: "Account A", businessModel: "b2b" }),
    other = createRevClient({ name: "Account B", businessModel: "b2b" });
  const owner: IntelligenceActor = {
    id: "michael",
    bot: false,
    global: true,
    clients: null,
    write: true,
    owner: true,
  };
  const restricted: IntelligenceActor = {
    id: "kristine_turner",
    bot: false,
    global: false,
    clients: [mine.id],
    write: true,
  };
  const doc = {
    kind: "document",
    title: "Welcome flow",
    body: "Use approved brand guidance.",
    scope: "account",
    scopeId: mine.id,
    status: "draft",
    tags: ["welcome"],
    confidence: "low",
  };
  const industry = k.createIndustry(owner, "Home services") as {
    id: string;
    name: string;
  };
  assert.equal(
    (k.createIndustry(owner, "home SERVICES") as { id: string }).id,
    industry.id,
  );
  k.assignIndustry(owner, mine.id, industry.id);
  k.assignIndustry(owner, other.id, industry.id);
  assert.equal(k.intelligenceIndustries(restricted)[0].clients.length, 1);
  assert.throws(
    () => k.createIndustry(restricted, "Blocked"),
    /Only department/,
  );
  assert.throws(
    () => k.assignIndustry(restricted, mine.id, industry.id),
    /Only department/,
  );
  assert.equal(
    k.intelligenceClients(restricted).some((c) => c.id === other.id),
    false,
  );
  const r = k.saveKnowledge(owner, doc);
  const foreign = k.saveKnowledge(owner, {
    ...doc,
    scopeId: other.id,
    title: "Private other account",
  });
  assert.throws(() => k.getKnowledge(restricted, foreign.id), /not found/);
  assert.throws(
    () =>
      k.saveKnowledge(
        restricted,
        { ...foreign, title: "Move other record", scopeId: mine.id },
        foreign.id,
      ),
    /not found/,
  );
  assert.throws(
    () => k.saveKnowledge(restricted, { ...doc, scopeId: other.id }),
    /not found/,
  );
  const revised = k.saveKnowledge(
    restricted,
    { ...r, body: "Updated", author: "Spoofed", version: 1 },
    r.id,
  );
  assert.equal(revised.author, "michael");
  assert.equal(revised.updatedBy, "kristine_turner");
  assert.equal(revised.version, 2);
  assert.throws(
    () => k.saveKnowledge(owner, { ...r, body: "Stale" }, r.id),
    /changed/,
  );
  assert.equal(k.knowledgeHistory(restricted, r.id).length, 2);
  assert.equal(k.knowledgeHistory(restricted, r.id)[1].body, doc.body);
  const shared = k.saveKnowledge(owner, {
    ...doc,
    scope: "department",
    scopeId: "",
    status: "draft",
  });
  assert.equal(
    k.listKnowledge(restricted).some((v) => v.id === shared.id),
    false,
  );
  const approved = k.saveKnowledge(
    owner,
    { ...shared, status: "approved" },
    shared.id,
  );
  assert.equal(
    k.listKnowledge(restricted).some((v) => v.id === shared.id),
    true,
  );
  assert.throws(
    () =>
      k.saveKnowledge(
        restricted,
        { ...approved, body: "Can't edit shared" },
        approved.id,
      ),
    /cannot change/,
  );
  assert.throws(
    () => k.saveKnowledge(restricted, { ...doc, status: "approved" }),
    /reviewer/,
  );
  const learning = {
    ...doc,
    kind: "learning",
    outcome: "Click rate increased",
    interpretation: "Audience changed too; causality uncertain.",
    nextAction: "Run controlled test",
    status: "proposed",
  };
  assert.throws(() => k.saveKnowledge(owner, learning), /evidence/);
  const lesson = k.saveKnowledge(owner, {
    ...learning,
    evidence: "Campaign report 2026-12, clicks/deliveries, 7-day attribution",
  });
  assert.equal(k.listKnowledge(owner, { q: "causality" })[0].id, lesson.id);
  assert.throws(() => k.saveKnowledge(owner, { ...doc, title: "" }), /empty/);
  assert.throws(
    () => k.saveKnowledge(owner, { ...doc, tags: new Array(21).fill("tag") }),
    /20 tags/,
  );
  assert.throws(
    () => k.createKnowledgeBot(restricted, { name: "Forbidden" }),
    /Owner/,
  );
  const key = k.createKnowledgeBot(owner, {
    name: "Research bot",
    clientIds: [mine.id],
    globalAccess: false,
    canWrite: true,
  });
  const bot = k.knowledgeBotActor(`Bearer ${key.token}`)!;
  assert.ok(bot);
  assert.equal(bot.id, `bot:${key.id}`);
  assert.equal(k.knowledgeBotActor("Bearer wrong"), null);
  assert.equal(
    k.listKnowledge(bot).some((v) => v.id === foreign.id),
    false,
  );
  assert.throws(
    () => k.saveKnowledge(bot, { ...doc, status: "approved" }),
    /human review/,
  );
  const proposal = k.saveKnowledge(bot, { ...doc, status: "proposed" });
  assert.equal(proposal.author, bot.id);
  assert.throws(
    () => k.saveKnowledge(bot, { ...approved, status: "draft" }, approved.id),
    /cannot change|human review/,
  );
  const globalKey = k.createKnowledgeBot(owner, {
    name: "Department bot",
    clientIds: [mine.id],
    globalAccess: true,
    canWrite: true,
  });
  const globalBot = k.knowledgeBotActor(`Bearer ${globalKey.token}`)!;
  assert.throws(
    () =>
      k.saveKnowledge(globalBot, { ...approved, status: "draft" }, approved.id),
    /human review/,
  );
  const botDraft = k.saveKnowledge(globalBot, {
    ...doc,
    scope: "department",
    scopeId: "",
    status: "proposed",
  });
  assert.equal(botDraft.author, globalBot.id);
  assert.throws(() => k.listKnowledgeBots(globalBot), /Owner/);
  assert.throws(
    () => k.createIndustry(globalBot, "Bot industry"),
    /Only department/,
  );
  const approvedAccount = k.saveKnowledge(
    owner,
    { ...revised, status: "approved" },
    revised.id,
  );
  assert.throws(
    () =>
      k.saveKnowledge(
        bot,
        { ...approvedAccount, status: "draft" },
        approvedAccount.id,
      ),
    /human review/,
  );
  const readKey = k.createKnowledgeBot(owner, {
    name: "Reader",
    clientIds: [mine.id],
    globalAccess: false,
    canWrite: false,
  });
  const reader = k.knowledgeBotActor(`Bearer ${readKey.token}`)!;
  assert.throws(() => k.saveKnowledge(reader, doc), /permissions/);
  const stored = getDb()
    .prepare("SELECT token_hash FROM lifecycle_knowledge_bots WHERE id=?")
    .get(key.id) as { token_hash: string };
  assert.notEqual(stored.token_hash, key.token);
  assert.equal(
    JSON.stringify(k.listKnowledgeBots(owner)).includes(key.token),
    false,
  );
  k.revokeKnowledgeBot(owner, key.id);
  assert.equal(k.knowledgeBotActor(`Bearer ${key.token}`), null);
  k.assignIndustry(owner, mine.id, "");
  assert.equal(k.intelligenceIndustries(restricted).length, 0);
});

test("bot HTTP API requires bearer identity, validates bodies and isolates account context", async (t) => {
  const cwd = process.cwd(),
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "cd-intelligence-http-"));
  process.chdir(dir);
  const { closeDbForTests } = await import("../src/lib/db");
  t.after(() => {
    closeDbForTests();
    process.chdir(cwd);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const k = await import("../src/lib/lifecycle-intelligence");
  const { createRevClient } = await import("../src/lib/revenue");
  const { GET, POST } = await import("../src/app/api/bots/knowledge/route");
  const { GET: context } =
    await import("../src/app/api/bots/knowledge/context/route");
  const owner: IntelligenceActor = {
    id: "michael",
    bot: false,
    global: true,
    clients: null,
    write: true,
    owner: true,
  };
  const mine = createRevClient({ name: "Mine", businessModel: "b2b" }),
    other = createRevClient({ name: "Other", businessModel: "b2b" });
  const key = k.createKnowledgeBot(owner, {
    name: "API bot",
    clientIds: [mine.id],
    globalAccess: false,
    canWrite: true,
  });
  const headers = {
    authorization: `Bearer ${key.token}`,
    "Content-Type": "application/json",
  };
  assert.equal(
    (await GET(new Request("http://local/api/bots/knowledge"))).status,
    401,
  );
  assert.equal(
    (
      await POST(
        new Request("http://local/api/bots/knowledge", {
          method: "POST",
          headers,
          body: "invalid",
        }),
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await POST(
        new Request("http://local/api/bots/knowledge", {
          method: "POST",
          headers,
          body: JSON.stringify({ body: "x".repeat(100001) }),
        }),
      )
    ).status,
    413,
  );
  const body = {
    kind: "document",
    title: "Bot resource",
    body: "Reference",
    scope: "account",
    scopeId: mine.id,
    status: "proposed",
    tags: [],
    confidence: "low",
  };
  const response = await POST(
    new Request("http://local/api/bots/knowledge", {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    }),
  );
  assert.equal(response.status, 201);
  assert.equal((await response.json()).record.updatedBy, `bot:${key.id}`);
  assert.match(response.headers.get("Cache-Control")!, /no-store/);
  assert.equal(
    (
      await context(
        new Request(
          `http://local/api/bots/knowledge/context?clientId=${other.id}`,
          { headers },
        ),
      )
    ).status,
    404,
  );
  const result = await context(
    new Request(`http://local/api/bots/knowledge/context?clientId=${mine.id}`, {
      headers,
    }),
  );
  assert.equal(result.status, 200);
  assert.equal((await result.json()).records.length, 0);
  k.revokeKnowledgeBot(owner, key.id);
  assert.equal(
    (await GET(new Request("http://local/api/bots/knowledge", { headers })))
      .status,
    401,
  );
});
