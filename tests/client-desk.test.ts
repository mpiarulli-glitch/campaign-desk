import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHmac } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { deskUrlKey, googleDrivePreviewUrl } from "../src/lib/google-drive-link";

// next/headers cookies() reads this. Install it before the import route loads next.
const globalAls = globalThis as { AsyncLocalStorage?: typeof AsyncLocalStorage };
if (!globalAls.AsyncLocalStorage) globalAls.AsyncLocalStorage = AsyncLocalStorage;

const DOC = "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789";
const FILE = "1FileIdFileIdFileIdFileIdFileId12";

test("google docs and drive links preview, and share one key across url shapes", () => {
  const edit = `https://docs.google.com/document/d/${DOC}/edit?usp=sharing`;
  const preview = `https://docs.google.com/document/d/${DOC}/preview`;
  assert.equal(googleDrivePreviewUrl(edit), `https://docs.google.com/document/d/${DOC}/preview`);
  assert.equal(deskUrlKey(edit), deskUrlKey(preview));
  assert.equal(
    googleDrivePreviewUrl(`https://drive.google.com/file/d/${FILE}/view`),
    `https://drive.google.com/file/d/${FILE}/preview`
  );
  assert.equal(googleDrivePreviewUrl("https://example.com/brand"), null);
  assert.equal(deskUrlKey("javascript:alert(1)"), null);
});

const SAMPLE = [
  {
    client: "Pipe It Right Plumbing, LLC",
    docs: [
      {
        section: "strategy",
        title: "Q1 strategy",
        doc_date: "2026-10-01",
        source_url: "https://docs.google.com/document/d/strat123456789012345678901234/edit?usp=sharing",
        content_md: "## This quarter\n\nKeep the recall series.",
      },
      {
        section: "questionnaire",
        title: "Intake",
        doc_date: "2026-09-12",
        source_url: "https://docs.google.com/document/d/quest12345678901234567890123/edit",
        content_md: "**Who buys?** Homeowners.",
      },
    ],
    brand: {
      colors: [{ name: "Soapstone", hex: "#F5EEE4", usage: "Backgrounds" }],
      fonts: [{ name: "Georgia", role: "Headlines", usage: "Campaign titles" }],
      voice: "Local and direct.",
      dos: ["Lead with the job"],
      donts: ["Hard sell"],
      audience: "Homeowners",
      messaging: "One partner for the whole job.",
      other_md: "",
      source_url: `https://docs.google.com/document/d/${DOC}/edit`,
    },
  },
  {
    client: "Not A Real Client",
    docs: [
      {
        section: "strategy",
        title: "Missing",
        source_url: "https://docs.google.com/document/d/missing123456789012345678901/edit",
        content_md: "Nope",
      },
    ],
  },
];

test("bulk import matches folded names, skips duplicates, and does not run without confirm", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cd-desk-"));
  const originalCwd = process.cwd();
  process.chdir(tmp);
  const { closeDbForTests, getDb, nowIso } = await import("../src/lib/db");
  const desk = await import("../src/lib/client-desk");

  t.after(() => {
    closeDbForTests();
    process.chdir(originalCwd);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const now = nowIso();
  const db = getDb();
  const insert = db.prepare(
    `INSERT INTO rev_clients (id, name, active, monthly_email_quota, created_at, updated_at)
     VALUES (?, ?, 1, 4, ?, ?)`
  );
  insert.run("cl_pipe", "Pipe It Right Plumbing", now, now);
  insert.run("cl_tom", "Tom & Jerry Co", now, now);
  insert.run("cl_acme_a", "Acme", now, now);
  insert.run("cl_acme_b", "Acme LLC", now, now);

  const refused = desk.parseDeskImportBody({ entries: SAMPLE });
  assert.equal(refused.ok, false);

  const parsed = desk.parseDeskImportBody({ confirm: "import", entries: SAMPLE });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  const docs = await import("../src/lib/client-desk-docs");
  const first = docs.importClientDeskDocs([
    ...parsed.entries,
    {
      client: "tom and jerry llc",
      docs: [
        {
          section: "strategy",
          title: "Welcome plan",
          source_url: "https://docs.google.com/document/d/tomdoc1234567890123456789012/edit",
          content_md: "Hello",
        },
      ],
    },
    {
      client: "Acme",
      docs: [
        {
          section: "brand_guide",
          title: "Kit",
          source_url: "https://docs.google.com/document/d/acmedoc123456789012345678901/edit",
          content_md: "Kit",
        },
      ],
    },
  ]);

  assert.deepEqual(
    first.matched.map((row) => row.clientName).sort(),
    ["Pipe It Right Plumbing", "Tom & Jerry Co"]
  );
  assert.deepEqual(first.unmatched, ["Not A Real Client"]);
  assert.equal(first.skipped.some((row) => row.client === "Acme"), true);
  const pipe = first.matched.find((row) => row.clientId === "cl_pipe");
  assert.ok(pipe);
  assert.equal(pipe.added, 3);

  const again = docs.importClientDeskDocs(parsed.entries);
  assert.equal(again.matched.length, 0);
  assert.equal(again.updated.length, 0);
  assert.equal(again.skipped.filter((row) => row.reason === "Already current.").length, 3);

  const revised = docs.importClientDeskDocs([
    {
      client: "Pipe It Right Plumbing",
      docs: [
        {
          section: "strategy",
          title: "Q1 strategy",
          doc_date: "2026-10-01",
          source_url: "https://docs.google.com/document/d/strat123456789012345678901234/edit",
          content_md: "## This quarter\n\nUpdated.",
        },
      ],
    },
  ]);
  assert.equal(revised.updated[0]?.updated, 1);

  const loaded = desk.loadClientDesk("cl_pipe");
  assert.ok(loaded);
  assert.equal(loaded.strategy[0]?.title, "Q1 strategy");
  assert.equal(loaded.strategy[0]?.contentMd.includes("Updated."), true);
  assert.equal(loaded.questionnaire.docs[0]?.title, "Intake");
  assert.equal(loaded.brand.colors[0]?.hex, "#F5EEE4");
  assert.equal(loaded.brand.voice, "Local and direct.");
  const count = db
    .prepare(`SELECT COUNT(*) AS n FROM client_desk_docs WHERE client_id = ?`)
    .get("cl_pipe") as { n: number };
  assert.equal(count.n, 2);
});

test("deliverables use the same met rule as the hub, and a note can be saved", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cd-desk-deliv-"));
  const originalCwd = process.cwd();
  process.chdir(tmp);
  const { closeDbForTests, getDb, nowIso } = await import("../src/lib/db");
  const { createCampaign } = await import("../src/lib/campaigns");
  const { currentPeriod } = await import("../src/lib/period");
  const hub = await import("../src/lib/lifecycle-hub");
  const desk = await import("../src/lib/client-desk");

  t.after(() => {
    closeDbForTests();
    process.chdir(originalCwd);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const now = nowIso();
  const period = currentPeriod();
  const db = getDb();
  db.prepare(
    `INSERT INTO rev_clients (id, name, active, monthly_email_quota, email_owner, created_at, updated_at)
     VALUES ('cl_harbor', 'Harbor Dental', 1, 4, 'kristine', ?, ?)`
  ).run(now, now);
  assert.equal(hub.addClientToHub("cl_harbor", null, "michael").ok, true);

  const sent = createCampaign({
    title: "Harbor monthly",
    clientName: "Harbor Dental",
    clientId: "cl_harbor",
    htmlContent: "<p>Hello from Harbor</p>",
    emailTitle: "March check-in",
    boardPeriod: period,
  });
  db.prepare(`UPDATE campaigns SET status = 'in_review' WHERE id = ?`).run(sent.id);

  createCampaign({
    title: "Harbor draft",
    clientName: "Harbor Dental",
    clientId: "cl_harbor",
    htmlContent: "<p>Not ready</p>",
    boardPeriod: period,
  });

  db.prepare(
    `INSERT INTO onboarding_prospects
      (id, ghl_opportunity_id, name, stage, created_at, updated_at)
     VALUES ('pr_harbor', 'opp_harbor', 'Harbor Dental LLC', 'questionnaire_completed', ?, ?)`
  ).run(now, now);
  db.prepare(
    `INSERT INTO onboarding_steps
      (id, prospect_id, title, kind, completed, completed_at, sort_order, created_at, updated_at)
     VALUES ('st_harbor', 'pr_harbor', 'Questionnaire Completed', 'manual', 1, ?, 6, ?, ?)`
  ).run(now, now, now);

  const docs = await import("../src/lib/client-desk-docs");
  const saved = docs.saveDeskDoc("cl_harbor", {
    section: "strategy",
    title: "Recall series",
    contentMd: "## This quarter\n\nKeep the recall series.",
  });
  assert.equal(saved.ok, true);

  const loaded = desk.loadClientDesk("cl_harbor", period);
  assert.ok(loaded);
  assert.equal(loaded.strategy[0]?.contentMd.includes("recall series"), true);
  assert.equal(loaded.deliverables.quota, 4);
  assert.equal(loaded.deliverables.delivered, 1);
  assert.equal(loaded.deliverables.items.length, 2);
  const met = loaded.deliverables.items.filter((item) => item.met);
  assert.equal(met.length, 1);
  assert.equal(met[0].title.includes("Harbor"), true);
  assert.equal(loaded.questionnaire.onboardingCompletedAt, now);
  assert.equal(loaded.designs.length, 2);
  assert.equal(loaded.designs.some((item) => item.title === "March check-in"), true);
  assert.equal(loaded.client.emailOwner, "kristine");

  const preview = desk.loadDesignPreview("cl_harbor", loaded.designs[0].id);
  assert.ok(preview);
  assert.match(preview.html, /Harbor|Not ready|Hello/);
});

test("dry run counts inserts, updates, skips, and unmatched names without writing", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cd-desk-dry-"));
  const originalCwd = process.cwd();
  process.chdir(tmp);
  const { closeDbForTests, getDb, nowIso } = await import("../src/lib/db");
  const docs = await import("../src/lib/client-desk-docs");

  t.after(() => {
    closeDbForTests();
    process.chdir(originalCwd);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const now = nowIso();
  const db = getDb();
  db.prepare(
    `INSERT INTO rev_clients (id, name, active, monthly_email_quota, created_at, updated_at)
     VALUES (?, ?, 1, 4, ?, ?)`
  ).run("cl_pipe", "Pipe It Right Plumbing", now, now);
  db.prepare(
    `INSERT INTO rev_clients (id, name, active, monthly_email_quota, created_at, updated_at)
     VALUES (?, ?, 1, 4, ?, ?)`
  ).run("cl_acme_a", "Acme", now, now);
  db.prepare(
    `INSERT INTO rev_clients (id, name, active, monthly_email_quota, created_at, updated_at)
     VALUES (?, ?, 1, 4, ?, ?)`
  ).run("cl_acme_b", "Acme LLC", now, now);

  const parsed = docs.parseDeskImportBody({ confirm: "import", dry_run: true, entries: SAMPLE });
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.dryRun, true);
  const stringFlag = docs.parseDeskImportBody({
    confirm: "import",
    dry_run: "true",
    entries: SAMPLE,
  });
  assert.equal(stringFlag.ok && stringFlag.dryRun, false);

  const pipe = parsed.entries[0];
  const firstDoc = (pipe.docs || [])[0];
  const preview = docs.previewClientDeskImport([
    { ...pipe, docs: [...(pipe.docs || []), firstDoc] },
    parsed.entries[1],
    {
      client: "Acme",
      docs: [
        {
          section: "brand_guide",
          title: "Kit",
          source_url: "https://docs.google.com/document/d/acmedoc123456789012345678901/edit",
          content_md: "Kit",
        },
      ],
    },
    {
      client: "   ",
      docs: [
        {
          section: "strategy",
          title: "Blank",
          source_url: "https://example.com/x",
          content_md: "x",
        },
      ],
    },
    { client: pipe.client, brand: pipe.brand },
  ]);

  assert.equal(preview.dry_run, true);
  assert.equal(preview.clients.matched, 2);
  assert.equal(preview.clients.unmatched, 1);
  assert.deepEqual(preview.unmatched, ["Not A Real Client"]);
  assert.deepEqual(preview.ambiguous, ["Acme"]);
  // Two new Pipe docs. The repeated doc, the unmatched doc, the ambiguous doc,
  // and the blank-name doc are skips. The second Pipe brand matches the first.
  assert.equal(preview.docs.insert, 2);
  assert.equal(preview.docs.update, 0);
  assert.equal(preview.docs.skip, 4);
  assert.equal(preview.brands.upsert, 1);

  const docCount = db.prepare(`SELECT COUNT(*) AS n FROM client_desk_docs`).get() as { n: number };
  const brandCount = db.prepare(`SELECT COUNT(*) AS n FROM client_desk_brand`).get() as { n: number };
  assert.equal(docCount.n, 0);
  assert.equal(brandCount.n, 0);

  docs.importClientDeskDocs(parsed.entries);
  const again = docs.previewClientDeskImport(parsed.entries);
  assert.deepEqual(again.unmatched, ["Not A Real Client"]);
  assert.equal(again.docs.insert, 0);
  assert.equal(again.docs.update, 0);
  assert.equal(again.docs.skip, 3);
  assert.equal(again.brands.upsert, 0);
  assert.equal(again.clients.matched, 1);

  const revised = docs.previewClientDeskImport([
    {
      client: "Pipe It Right Plumbing",
      docs: [
        {
          section: "strategy",
          title: "Q1 strategy",
          doc_date: "2026-10-01",
          source_url: "https://docs.google.com/document/d/strat123456789012345678901234/edit",
          content_md: "## This quarter\n\nUpdated.",
        },
      ],
      brand: {
        ...(pipe.brand || {}),
        voice: "Warmer.",
      },
    },
  ]);
  assert.equal(revised.docs.update, 1);
  assert.equal(revised.brands.upsert, 1);
  const still = db
    .prepare(`SELECT content_md FROM client_desk_docs WHERE client_id = ? AND section = 'strategy'`)
    .get("cl_pipe") as { content_md: string };
  assert.equal(still.content_md.includes("Updated."), false);
  const voice = db.prepare(`SELECT voice FROM client_desk_brand WHERE client_id = ?`).get("cl_pipe") as {
    voice: string;
  };
  assert.equal(voice.voice, "Local and direct.");
});

const IMPORT_TOKEN = "client-import-test-token-0123456789abcdef";
const SHORT_TOKEN = "too-short-to-authorize";
const SESSION_SECRET = "client-import-session-secret";

function adminCookie(): string {
  const payload = `admin:${Date.now()}`;
  const signature = createHmac("sha256", SESSION_SECRET).update(payload).digest("hex");
  return `${payload}.${signature}`;
}

async function withCookies<T>(token: string | null, fn: () => Promise<T>): Promise<T> {
  const { RequestCookies } = await import("next/dist/compiled/@edge-runtime/cookies");
  const { workAsyncStorage } = await import(
    "next/dist/server/app-render/work-async-storage.external.js"
  );
  const { workUnitAsyncStorage } = await import(
    "next/dist/server/app-render/work-unit-async-storage.external.js"
  );
  const headers = new Headers();
  if (token) headers.set("cookie", `cd_session=${token}`);
  const jar = new RequestCookies(headers);
  const workStore = { route: "/api/lifecycle/clients/import" };
  const workUnit = { type: "request", phase: "render", cookies: jar };
  return workAsyncStorage.run(workStore as never, () =>
    workUnitAsyncStorage.run(workUnit as never, fn)
  );
}

test("import route accepts a bearer token only for this route, and ignores it when unset", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cd-desk-token-"));
  const originalCwd = process.cwd();
  const previousToken = process.env.CLIENT_IMPORT_TOKEN;
  const previousSecret = process.env.SESSION_SECRET;
  delete process.env.CLIENT_IMPORT_TOKEN;
  process.env.SESSION_SECRET = SESSION_SECRET;
  process.chdir(tmp);

  const { closeDbForTests, getDb, nowIso } = await import("../src/lib/db");
  closeDbForTests();
  const { POST } = await import("../src/app/api/lifecycle/clients/import/route");

  const logged: string[] = [];
  const methods = ["log", "info", "warn", "error", "debug"] as const;
  const originals = methods.map((method) => console[method]);
  for (const method of methods) {
    console[method] = (...args: unknown[]) => {
      logged.push(args.map((arg) => String(arg)).join(" "));
    };
  }

  t.after(() => {
    methods.forEach((method, index) => {
      console[method] = originals[index];
    });
    closeDbForTests();
    process.chdir(originalCwd);
    if (previousToken === undefined) delete process.env.CLIENT_IMPORT_TOKEN;
    else process.env.CLIENT_IMPORT_TOKEN = previousToken;
    if (previousSecret === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = previousSecret;
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const routeSource = fs.readFileSync(
    path.join(originalCwd, "src/app/api/lifecycle/clients/import/route.ts"),
    "utf8"
  );
  assert.match(routeSource, /timingSafeEqual/);
  assert.doesNotMatch(routeSource, /console\.(log|info|warn|error|debug)/);
  const srcHits: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name === ".next") continue;
        walk(full);
        continue;
      }
      if (!entry.name.endsWith(".ts") && !entry.name.endsWith(".tsx")) continue;
      const text = fs.readFileSync(full, "utf8");
      if (text.includes("CLIENT_IMPORT_TOKEN")) srcHits.push(path.relative(originalCwd, full));
    }
  };
  walk(path.join(originalCwd, "src"));
  assert.deepEqual(srcHits, ["src/app/api/lifecycle/clients/import/route.ts"]);

  const now = nowIso();
  getDb()
    .prepare(
      `INSERT INTO rev_clients (id, name, active, monthly_email_quota, created_at, updated_at)
       VALUES ('cl_pipe', 'Pipe It Right Plumbing', 1, 4, ?, ?)`
    )
    .run(now, now);

  const body = { confirm: "import", entries: [SAMPLE[0]] };

  async function post(
    payload: unknown,
    auth: { bearer?: string; cookie?: string | null; contentLength?: number } = {}
  ) {
    const headers = new Headers({ "content-type": "application/json" });
    if (auth.bearer !== undefined) headers.set("authorization", `Bearer ${auth.bearer}`);
    if (auth.contentLength !== undefined) headers.set("content-length", String(auth.contentLength));
    const request = new Request("http://localhost/api/lifecycle/clients/import", {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    });
    const response = await withCookies(auth.cookie ?? null, () => POST(request));
    const json = (await response.json()) as Record<string, unknown>;
    return { status: response.status, json };
  }

  const unsigned = await post(body, { bearer: IMPORT_TOKEN });
  assert.equal(unsigned.status, 401);
  assert.deepEqual(unsigned.json, { error: "Admins only" });

  const asAdmin = await post(body, { cookie: adminCookie() });
  assert.equal(asAdmin.status, 200);
  assert.equal(Array.isArray(asAdmin.json.unmatched), true);
  assert.deepEqual(asAdmin.json.unmatched, []);

  process.env.CLIENT_IMPORT_TOKEN = SHORT_TOKEN;
  const shortToken = await post(body, { bearer: SHORT_TOKEN });
  assert.equal(shortToken.status, 401);
  assert.deepEqual(shortToken.json, { error: "Admins only" });

  process.env.CLIENT_IMPORT_TOKEN = IMPORT_TOKEN;
  const wrongLength = await post(body, { bearer: `${IMPORT_TOKEN}x` });
  assert.equal(wrongLength.status, 401);
  const wrongSameLength = await post(body, { bearer: `${"d".repeat(IMPORT_TOKEN.length)}` });
  assert.equal(wrongSameLength.status, 401);

  const unconfirmed = await post({ entries: [SAMPLE[0]] }, { bearer: IMPORT_TOKEN });
  assert.equal(unconfirmed.status, 400);

  const dry = await post(
    {
      confirm: "import",
      dry_run: true,
      entries: [
        {
          client: "Pipe It Right Plumbing, LLC",
          docs: [
            {
              ...(SAMPLE[0].docs || [])[0],
              content_md: "## This quarter\n\nDry run only.",
            },
            (SAMPLE[0].docs || [])[1],
          ],
          brand: SAMPLE[0].brand,
        },
        SAMPLE[1],
      ],
    },
    { bearer: IMPORT_TOKEN }
  );
  assert.equal(dry.status, 200);
  assert.equal(dry.json.dry_run, true);
  const dryBody = dry.json as {
    unmatched: string[];
    clients: { matched: number; unmatched: number };
    docs: { insert: number; update: number; skip: number };
    brands: { upsert: number };
  };
  assert.deepEqual(dryBody.unmatched, ["Not A Real Client"]);
  assert.equal(dryBody.clients.matched, 1);
  assert.equal(dryBody.clients.unmatched, 1);
  assert.equal(dryBody.docs.update, 1);
  assert.equal(dryBody.docs.skip, 2);
  assert.equal(dryBody.docs.insert, 0);
  assert.equal(dryBody.brands.upsert, 0);
  const unchanged = getDb()
    .prepare(`SELECT content_md FROM client_desk_docs WHERE client_id = 'cl_pipe' AND section = 'strategy'`)
    .get() as { content_md: string };
  assert.equal(unchanged.content_md.includes("Dry run only."), false);

  const docsBefore = getDb().prepare(`SELECT COUNT(*) AS n FROM client_desk_docs`).get() as { n: number };
  const huge = await post(body, { bearer: IMPORT_TOKEN, contentLength: 17 * 1024 * 1024 });
  assert.equal(huge.status, 413);
  const docsAfter = getDb().prepare(`SELECT COUNT(*) AS n FROM client_desk_docs`).get() as { n: number };
  assert.equal(docsAfter.n, docsBefore.n);

  delete process.env.CLIENT_IMPORT_TOKEN;
  const disabledAgain = await post(
    { confirm: "import", entries: [SAMPLE[1]] },
    { bearer: IMPORT_TOKEN }
  );
  assert.equal(disabledAgain.status, 401);
  assert.deepEqual(disabledAgain.json, { error: "Admins only" });

  assert.equal(logged.some((line) => line.includes(IMPORT_TOKEN) || line.includes(SHORT_TOKEN)), false);
});
