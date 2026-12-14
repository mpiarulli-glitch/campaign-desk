import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { deskUrlKey, googleDrivePreviewUrl } from "../src/lib/google-drive-link";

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
