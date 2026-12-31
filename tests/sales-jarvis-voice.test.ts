import test from "node:test";
import assert from "node:assert/strict";
import { clipVoiceLine, JARVIS_VOICE_MAX_CHARS } from "../src/lib/sales/jarvis-voice";
import { JARVIS_PIPER_VOICE, JARVIS_XAI_VOICE } from "../src/lib/sales/jarvis-speak";

test("voice lines are trimmed and capped", () => {
  assert.equal(clipVoiceLine("  Open pipeline is ready.  "), "Open pipeline is ready.");
  assert.equal(clipVoiceLine("a".repeat(JARVIS_VOICE_MAX_CHARS + 20)).length, JARVIS_VOICE_MAX_CHARS);
});

test("JARVIS uses the British Leo voice, with a neural fallback", () => {
  assert.equal(JARVIS_XAI_VOICE, "leo");
  assert.equal(JARVIS_PIPER_VOICE, "Northern English");
});
