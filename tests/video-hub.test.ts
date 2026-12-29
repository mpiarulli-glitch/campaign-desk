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

test("visual angles have distinct shots and compatible mixes", async () => {
  const { suggestedMix } = await import("../src/lib/video-script");
  for (const o of examples) {
    const { groups } = script(o);
    assert.equal(new Set(groups[0].map((r) => r.camera)).size, 10);
    assert.equal(new Set(groups[0].map((r) => r.angle)).size, 10);
    groups[0].forEach((r, i) => {
      assert.ok(r.framing && r.line && r.text);
      assert.ok(suggestedMix(i).every((n, g) => groups[g][n]));
    });
  }
});
test("review notes stay internal across script edits and can be resolved", async () => {
  const { postReview, reviews, resolveReview } =
    await import("../src/lib/video-store");
  const cwd = process.cwd(),
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "video-review-"));
  try {
    process.chdir(dir);
    const a = saveOffer(examples[0], 0, 0)!;
    postReview(a.id, 1, 4, 0, "Reviewer", "private revision");
    assert.throws(() => postReview(a.id, 1, 12, 2, "Reviewer", "bad"));
    const edited = saveOffer(
      {
        ...a.offer,
        edits: { visual4: "Open on the gauge", spoken4: "Watch this." },
      },
      a.id,
      1,
    )!;
    const result = readSheet(a.token)!;
    assert.equal(result.sheet.groups[0][4].camera, "Open on the gauge");
    assert.equal(result.sheet.groups[0][4].line, "Watch this.");
    assert.ok(!JSON.stringify(result).includes("private revision"));
    assert.equal(reviews()[0].version, 1);
    resolveReview(reviews()[0].id, true);
    assert.equal(reviews()[0].resolved, 1);
    removeOffer(a.id, edited.version);
    assert.equal(reviews().length, 0);
  } finally {
    closeDbForTests();
    process.chdir(cwd);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("body duration excludes the hook, CTA and hold and follows custom edits", async () => {
  const { bodyTiming } = await import("../src/lib/video-script");
  for (const offer of [...examples, blank]) {
    const [hooks, bodies, ctas] = script(offer).groups;
    for (const row of bodies) {
      const { seconds, label } = bodyTiming(row.line);
      assert.ok(seconds >= 15 && seconds <= 20, row.line);
      assert.equal(row.timing, label);
    }
    assert.equal(hooks[0].timing, "5 sec");
    assert.equal(ctas[0].timing, "Hold 2 sec after");
  }
  const edited = script({
    ...examples[0],
    edits: { body0: "one two three four five" },
  });
  assert.equal(edited.groups[1][0].timing, "~1.7 sec");
  assert.match(bodyTiming("short").advice, /Expand/);
  assert.match(bodyTiming("long ".repeat(61)).advice, /Trim/);
});
test("saved pace controls estimates without replacing custom scripts", async () => {
  const { clean, bodyTiming, readSpeeds } =
    await import("../src/lib/video-script");
  const line = "word ".repeat(45).trim();
  assert.equal(bodyTiming(line).seconds, 15);
  for (const wpm of readSpeeds) {
    for (const sample of examples) {
      const offer = clean({ ...sample, wpm });
      assert.equal(offer.wpm, wpm);
      for (const b of script(offer).groups[1])
        assert.equal(bodyTiming(b.line, wpm).advice, "");
      const row = script({ ...offer, edits: { body0: line } }).groups[1][0];
      assert.equal(row.line, line);
      assert.equal(row.timing, bodyTiming(line, wpm).label);
    }
  }
});
