import test from "node:test";
import assert from "node:assert/strict";
import { createElement, useState } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { usePersistentReviewDraft } from "../src/hooks/usePersistentReviewDraft";

test("unavailable storage protects unsent feedback but allows leaving an empty review", async () => {
  const names = ["window", "document", "indexedDB"] as const;
  const originals = names.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, "window", { configurable: true, value: Object.assign(new EventTarget(), { setTimeout, clearTimeout }) });
  Object.defineProperty(globalThis, "document", { configurable: true, value: Object.assign(new EventTarget(), { visibilityState: "visible" }) });
  Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: { open() { throw new Error("Storage disabled"); } } });
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  let ready = false;
  let change: (value: string) => void = () => {};
  let save: () => Promise<boolean> = async () => false;
  function Harness() {
    const [body, setBody] = useState("");
    const draft = usePersistentReviewDraft("unavailable", body, (value) => setBody(value || ""), Boolean);
    ready = draft.ready;
    change = setBody;
    save = draft.saveNow;
    return null;
  }
  let renderer: ReactTestRenderer | undefined;
  try {
    await act(async () => { renderer = create(createElement(Harness)); });
    for (let i = 0; i < 50 && !ready; i++) await act(async () => { await new Promise((resolve) => setImmediate(resolve)); });
    assert.equal(ready, true);
    await act(async () => { change("Keep my unsent feedback"); });
    await act(async () => { assert.equal(await save(), false); });
    await act(async () => { change(""); });
    await act(async () => { assert.equal(await save(), true); });
  } finally {
    await act(async () => { renderer?.unmount(); });
    names.forEach((name, i) => {
      if (originals[i]) Object.defineProperty(globalThis, name, originals[i]!);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
});
