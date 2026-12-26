import test from "node:test";
import assert from "node:assert/strict";
import { isReviewTap } from "../src/lib/review-gesture";
test("pin taps tolerate finger jitter but not a scrolling gesture", () => {
  assert.equal(isReviewTap({ x: 140, y: 220 }, { x: 140, y: 220 }), true);
  assert.equal(isReviewTap({ x: 140, y: 220 }, { x: 143, y: 224 }), true);
  assert.equal(isReviewTap({ x: 140, y: 220 }, { x: 140, y: 320 }), false);
  assert.equal(isReviewTap({ x: 140, y: 220 }, { x: 120, y: 200 }), false);
});
