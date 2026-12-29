import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import {
  AppRouterContext,
  type AppRouterInstance,
} from "next/dist/shared/lib/app-router-context.shared-runtime";
import { ReviewInbox } from "../src/components/reviews/ReviewInbox";

test("Next review waits for draft protection, skips revision work, and refuses navigation when saving fails", async () => {
  const originalSelf = Object.getOwnPropertyDescriptor(globalThis, "self");
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window"),
    originalFetch = globalThis.fetch;
  const fakeWindow = Object.assign(new EventTarget(), {
    setTimeout,
    clearTimeout,
  });
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: fakeWindow,
  });
  Object.defineProperty(globalThis, "self", {
    configurable: true,
    value: fakeWindow,
  });
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const pushed: string[] = [];
  const router: AppRouterInstance = {
    back() {},
    forward() {},
    refresh() {},
    prefetch: async () => {},
    push(href) {
      pushed.push(href);
    },
    replace() {},
  };
  const row = (id: string, category: string) => ({
    id,
    title: id,
    assignedToMe: id !== "someone-else",
    client: id,
    category,
    href: `/review/${id}`,
    status: "internal_review",
    overdue: false,
    dueOn: null,
    waitingDays: 1,
  });
  globalThis.fetch = async () =>
    Response.json({
      items: [
        row("current", "review"),
        row("revision-only", "revision"),
        row("someone-else", "review"),
        row("next-assigned", "review"),
      ],
    });
  let renderer: ReactTestRenderer | null = null;
  let release: (saved: boolean) => void = () => {};
  const save = () =>
    new Promise<boolean>((resolve) => {
      release = resolve;
    });
  const render = (beforeNavigate: () => Promise<boolean>, disabled = false) =>
    createElement(
      AppRouterContext.Provider,
      { value: router },
      createElement(ReviewInbox, { currentId: "current", beforeNavigate, disabled }),
    );
  try {
    await act(async () => {
      renderer = create(render(save));
    });
    await act(async () => {
      await new Promise((resolve) => setImmediate(resolve));
    });
    const next = () =>
      renderer!.root
        .findAllByType("button")
        .find((button) =>
          String(button.props.children).includes("Next review"),
        )!;
    assert.ok(next());
    await act(async () => {
      next().props.onClick();
    });
    assert.deepEqual(pushed, []);
    await act(async () => {
      release(true);
      await Promise.resolve();
    });
    assert.deepEqual(pushed, ["/review/next-assigned"]);
    await act(async () => {
      renderer!.update(render(async () => false));
    });
    await act(async () => {
      next().props.onClick();
      await Promise.resolve();
    });
    assert.equal(pushed.length, 1);
    await act(async () => { renderer!.update(render(async () => true, true)); });
    assert.equal(next().props.disabled, true);
    await act(async () => { next().props.onClick(); });
    assert.equal(pushed.length, 1);
    assert.ok(
      JSON.stringify(renderer!.toJSON()).includes("draft could not be saved"),
    );
  } finally {
    if (renderer) await act(async () => renderer!.unmount());
    globalThis.fetch = originalFetch;
    if (originalSelf) Object.defineProperty(globalThis, "self", originalSelf);
    else Reflect.deleteProperty(globalThis, "self");
    if (originalWindow)
      Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
