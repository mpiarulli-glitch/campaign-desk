import test from "node:test";
import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import {
  readDraft,
  writeDraft,
  reviewDraftKey,
} from "../src/lib/review-drafts";

test("draft storage round-trips text, images, pins and replies without sharing across accounts or variants", async () => {
  const key = reviewDraftKey(
    "kristine_turner",
    "private-review",
    "email-one",
    "a",
  );
  const payload = {
    body: "Keep this feedback",
    images: [
      {
        id: "attachment",
        dataUrl: "data:image/png;base64," + "A".repeat(6_000_000),
      },
    ],
    replyDrafts: { comment: "A reply in progress" },
    authorName: "Kristine Turner",
  };
  await writeDraft(key, payload);
  assert.deepEqual(await readDraft(key), payload);
  assert.equal(
    await readDraft(
      reviewDraftKey("michael", "private-review", "email-one", "a"),
    ),
    null,
  );
  assert.equal(
    await readDraft(
      reviewDraftKey("kristine_turner", "private-review", "email-one", "b"),
    ),
    null,
  );
  const pinKey = reviewDraftKey(
    "kristine_turner",
    "private-review",
    "email-one",
    "a",
    "inline",
  );
  const pin = {
    compose: { kind: "pin", pinX: 35, pinY: 65, top: 200, left: 100 },
    body: "Pinned note in progress",
  };
  await writeDraft(pinKey, pin);
  assert.deepEqual(await readDraft(pinKey), pin);
  await writeDraft(key, null);
  assert.equal(await readDraft(key), null);
  assert.deepEqual(await readDraft(pinKey), pin);
});
test("draft updates are committed in order before a review changes", async () => {
  const key = reviewDraftKey("guest", "review", "email", "a");
  await writeDraft(key, { body: "First version" });
  await writeDraft(key, { body: "Latest version" });
  assert.deepEqual(await readDraft(key), { body: "Latest version" });
  await writeDraft(key, null);
  assert.equal(await readDraft(key), null);
});

test("the last typed text survives when a page closes before its IndexedDB write finishes", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const memory = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => memory.get(key) || null,
      setItem: (key: string, value: string) => {
        memory.set(key, value);
      },
    },
  });
  try {
    const { mirrorDraft } = await import("../src/lib/review-drafts");
    const key = reviewDraftKey("guest", "page-close", "email", "a");
    await writeDraft(key, { body: "Previously committed" }, 1);
    mirrorDraft(key, { body: "Latest text typed before closing" });
    assert.deepEqual(await readDraft(key), {
      body: "Latest text typed before closing",
    });
    mirrorDraft(key, null);
    assert.equal(
      await readDraft(key),
      null,
      "A cleared draft must not come back from older IndexedDB data",
    );
  } finally {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

test("a last-second text backup reuses already committed image bytes", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const memory = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => memory.get(key) || null,
      setItem: (key: string, value: string) => {
        memory.set(key, value);
      },
    },
  });
  try {
    const { mirrorDraft } = await import("../src/lib/review-drafts");
    const key = reviewDraftKey("guest", "image-recovery", "email", "a");
    const images = [{ id: "one", dataUrl: "data:image/png;base64,aGk=" }];
    await writeDraft(key, { body: "Old text", images }, 1);
    mirrorDraft(key, { body: "Last-second change", images });
    assert.deepEqual(await readDraft(key), {
      body: "Last-second change",
      images,
    });
  } finally {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});
