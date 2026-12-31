import test from "node:test";
import assert from "node:assert/strict";
import { clipVoiceLine, JARVIS_VOICE_MAX_CHARS } from "../src/lib/sales/jarvis-voice";

test("voice lines are trimmed and capped", () => {
  assert.equal(clipVoiceLine("  Open pipeline is ready.  "), "Open pipeline is ready.");
  assert.equal(clipVoiceLine("a".repeat(JARVIS_VOICE_MAX_CHARS + 20)).length, JARVIS_VOICE_MAX_CHARS);
});
