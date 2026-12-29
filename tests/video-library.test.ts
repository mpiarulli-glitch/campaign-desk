import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getDb, closeDbForTests } from "../src/lib/db";
import { ordered, parseAds, sampleAds, spoken } from "../src/lib/film";
import { reels, addReel, updateReel, publicReel } from "../src/lib/film-store";
test("multi-ad paste groups shared clips and preserves each ad's sequence", () => {
  const c = parseAds(sampleAds);
  assert.equal(c.length, 9);
  assert.equal(c.filter((x) => spoken(x.kind)).length, 6);
  assert.deepEqual(
    ordered(c, "Upfront pricing").map((x) => x.kind),
    ["Visual", "Hook", "Body", "CTA", "B-roll"],
  );
  assert.equal(c.find((x) => x.kind === "CTA")?.ads.length, 2);
  assert.equal(
    parseAds("**Hook 1:** One\nBody: Two\ncontinued\nCTA: Three")[1].text,
    "Two continued",
  );
  for (const raw of [
    "Ad 1: Missing",
    "Hook:",
    "Visual: instructions",
    "Hook: Test\nInternal: secret",
    "Ad: x\nHook: Hi\nAd: x\nBody: hi",
  ])
    assert.throws(() => parseAds(raw));
});
test("client links only show speech, edits reset captured lines and stale changes fail", () => {
  const cwd = process.cwd(),
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "film-"));
  try {
    process.chdir(dir);
    getDb()
      .exec(`INSERT INTO rev_clients(id,name,created_at,updated_at) VALUES('c','Sample','',''),('other','Other','','');
 INSERT INTO scheduled_sends(id,client_id,title,send_date,requested_by_client,created_at,updated_at) VALUES('s','c','Shoot','2026-12-28',1,'','')`);
    assert.throws(() => addReel("other", "s", "", sampleAds));
    let pack = addReel("c", "s", "", sampleAds);
    assert.equal(pack.token, null);
    pack = updateReel(
      pack.id,
      pack.version,
      { type: "note", index: 1, value: "Internal only" },
      "Reviewer",
    )!;
    assert.equal(updateReel(pack.id, 1, { type: "share" }, "Staff"), null);
    pack = updateReel(
      pack.id,
      pack.version,
      { type: "state", index: 1, value: "Got it" },
      "Staff",
    )!;
    pack = updateReel(
      pack.id,
      pack.version,
      { type: "edit", index: 1, value: "New line" },
      "Staff",
    )!;
    assert.equal(pack.clips[1].state, "Retake");
    pack = updateReel(
      pack.id,
      pack.version,
      { type: "resolve", index: 1, note: 0 },
      "Staff",
    )!;
    pack = updateReel(pack.id, pack.version, { type: "share" }, "Staff")!;
    const token = pack.token!;
    closeDbForTests();
    assert.equal(reels()[0].clips[1].notes[0].done, true);
    assert.equal(publicReel(token)?.takes.length, 6);
    assert.equal(publicReel(token)?.takes[0].text, "New line");
    assert.doesNotMatch(
      JSON.stringify(publicReel(token)),
      /Reviewer|Internal only|thermostat, then|B-roll|notes|token/,
    );
    updateReel(pack.id, pack.version, { type: "revoke" }, "Staff");
    assert.equal(publicReel(token), null);
  } finally {
    closeDbForTests();
    process.chdir(cwd);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
