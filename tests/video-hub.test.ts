import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { closeDbForTests } from "../src/lib/db";
import { script, examples, blank } from "../src/lib/video-script";
import {
  saveOffer,
  library,
  readSheet,
  setShot,
  removeOffer,
} from "../src/lib/video-store";

test("each offer creates modular takes, timings, cues and proof shots", () => {
  for (const offer of examples) {
    const { groups, shots } = script(offer);
    assert.deepEqual(
      groups.map((g) => g.length),
      [10, 3, 10],
    );
    assert.ok(groups[2].every((x) => x.timing.includes("2 sec")));
    assert.ok(groups.flat().every((r) => r.camera && r.text && r.line));
    assert.equal(shots.length, 6);
  }
  assert.notDeepEqual(script(examples[0]).shots, script(examples[1]).shots);
  assert.match(script(blank).groups[0][0].line, /\[Main pain point\]/);
});
test("client links exclude notes and other offers, save independent checks, and expire on deletion", () => {
  const cwd = process.cwd(),
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "video-test-"));
  try {
    process.chdir(dir);
    const a = saveOffer({ ...examples[0], notes: "private-only" }, 0, 0)!;
    const b = saveOffer(examples[1], 0, 0)!;
    assert.notEqual(a.token, b.token);
    assert.equal(readSheet("invalid"), null);
    assert.doesNotMatch(
      JSON.stringify(readSheet(a.token)),
      /private-only|Pearl House|notes|token/,
    );
    assert.equal(setShot(a.token, 1, 3, true), 8);
    assert.equal(setShot(a.token, 1, 0, true), 9);
    assert.equal(setShot(a.token, 1, 6, true), null);
    closeDbForTests();
    assert.equal(library().length, 2);
    assert.equal(readSheet(a.token)?.mask, 9);
    assert.equal(readSheet(b.token)?.mask, 0);
    assert.equal(saveOffer(examples[1], a.id, 1)?.mask, 0);
    assert.equal(saveOffer(examples[0], a.id, 1), null);
    assert.equal(setShot(a.token, 1, 1, true), null);
    assert.equal(removeOffer(a.id, 2), true);
    assert.equal(readSheet(a.token), null);
  } finally {
    closeDbForTests();
    process.chdir(cwd);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
