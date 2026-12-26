import test from "node:test";
import assert from "node:assert/strict";
import { createElement, useMemo, useState } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import "fake-indexeddb/auto";
import { usePersistentReviewDraft } from "../src/hooks/usePersistentReviewDraft";
import { readDraft } from "../src/lib/review-drafts";

test("typing, switching emails and remounting restore the correct draft without blanking saved text", async () => {
  const fakeWindow = Object.assign(new EventTarget(), {
    setTimeout,
    clearTimeout,
  });
  const fakeDocument = Object.assign(new EventTarget(), {
    visibilityState: "visible",
  });
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window"),
    originalDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: fakeWindow,
  });
  Object.defineProperty(globalThis, "document", {
    configurable: true,
    value: fakeDocument,
  });
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  let ready = false;
  const hydrated = async () => {
    for (let i = 0; i < 50 && !ready; i++)
      await act(async () => {
        await new Promise((resolve) => setImmediate(resolve));
      });
    assert.equal(ready, true);
  };
  let value = "",
    change: (text: string) => void = () => {},
    save: () => Promise<boolean> = async () => false;
  function Harness({ draftKey }: { draftKey: string }) {
    const [body, setBody] = useState("");
    const payload = useMemo(() => ({ body }), [body]);
    const draft = usePersistentReviewDraft(
      draftKey,
      payload,
      (row) => setBody(row?.body || ""),
      (row) => !!row.body,
    );
    value = body;
    ready = draft.ready;
    change = setBody;
    save = draft.saveNow;
    return null;
  }
  let renderer: ReactTestRenderer | null = null;
  try {
    await act(async () => {
      renderer = create(
        createElement(Harness, { draftKey: "lifecycle-email-one" }),
      );
    });
    await hydrated();
    await act(async () => {
      change("First email note");
    });
    await act(async () => {
      assert.equal(await save(), true);
    });
    assert.deepEqual(await readDraft("lifecycle-email-one"), {
      body: "First email note",
    });
    await act(async () => {
      renderer!.update(
        createElement(Harness, { draftKey: "lifecycle-email-two" }),
      );
    });
    await hydrated();
    assert.equal(value, "");
    await act(async () => {
      change("Second email note");
    });
    await act(async () => {
      await save();
      renderer!.unmount();
    });
    await act(async () => {
      renderer = create(
        createElement(Harness, { draftKey: "lifecycle-email-two" }),
      );
    });
    await hydrated();
    assert.equal(value, "Second email note");
    await act(async () => {
      renderer!.update(
        createElement(Harness, { draftKey: "lifecycle-email-one" }),
      );
    });
    await hydrated();
    assert.equal(value, "First email note");
    await act(async () => {
      change("");
      await Promise.resolve();
    });
    await act(async () => {
      await save();
    });
    assert.equal(await readDraft("lifecycle-email-one"), null);
  } finally {
    if (renderer)
      await act(async () => {
        renderer!.unmount();
      });
    if (originalWindow)
      Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
    if (originalDocument)
      Object.defineProperty(globalThis, "document", originalDocument);
    else Reflect.deleteProperty(globalThis, "document");
  }
});
