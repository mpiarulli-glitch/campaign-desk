import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CAPABILITIES, defaultAllowed, subjectFor } from "../src/lib/access";
import { slugForName } from "../src/lib/team";

test("Nate Box is Nathan's Basecamp name, not a second person", () => {
  assert.equal(slugForName("Nathan Box"), "nathan");
  assert.equal(slugForName("Nate Box"), "nathan");
  assert.equal(slugForName("Nate"), null);
  assert.equal(slugForName("Nathan Cook"), null);

  const jack = subjectFor("jack");
  const nathan = subjectFor("nathan");
  for (const cap of CAPABILITIES) {
    assert.equal(
      defaultAllowed(cap.key, nathan),
      defaultAllowed(cap.key, jack),
      `${cap.key} should match Jack's production default`
    );
  }
  assert.equal(defaultAllowed("page.production", nathan), true);
  assert.equal(defaultAllowed("page.forecast", nathan), true);
  assert.equal(defaultAllowed("page.website", nathan), false);
  assert.equal(defaultAllowed("page.campaigns", nathan), false);
});

test("Nathan is on Home, Forecast, and both schedule names", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cd-nathan-roster-"));
  const originalCwd = process.cwd();
  process.chdir(tmp);
  t.after(() => {
    process.chdir(originalCwd);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const hub = await import("../src/lib/hub-work");
  const forecast = await import("../src/lib/forecast");
  const access = await import("../src/lib/snapshot-department-access");
  const { closeDbForTests } = await import("../src/lib/db");
  t.after(() => closeDbForTests());

  const home = hub.readHubHome({ person: "michael", isAdmin: true });
  const nathan = home.people.find((person) => person.slug === "nathan");
  assert.deepEqual(nathan, { slug: "nathan", label: "Nathan Box" });

  const week = forecast.weekSummaryForAllPeople("2026-11-23");
  assert.equal(week.find((row) => row.person === "nathan")?.label, "Nathan Box");

  assert.deepEqual(access.assignedSnapshotDepartments("nathan"), ["video"]);
  assert.deepEqual(access.visibleSnapshotDepartments(subjectFor("nathan")), ["video"]);

  const { drafts } = hub.collectSyncDrafts({
    person: null,
    clients: [],
    assignments: [],
    projects: [
      {
        projectId: "video",
        todos: [
          { id: "full", title: "Cut the reel", assigneeNames: ["Nathan Box"] },
          { id: "nick", title: "Color the reel", assigneeNames: ["Nate Box"] },
          { id: "other", title: "Paula's cut", assigneeNames: ["Paula Loomis"] },
        ],
      },
    ],
  });
  const byId = new Map(drafts.map((draft) => [draft.id, draft]));
  assert.deepEqual(byId.get("full")?.assigneeSlugs, ["nathan"]);
  assert.deepEqual(byId.get("nick")?.assigneeSlugs, ["nathan"]);
  assert.deepEqual(byId.get("other")?.assigneeSlugs, []);
});
