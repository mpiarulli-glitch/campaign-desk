"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { mirrorDraft, readDraft, writeDraft } from "@/lib/review-drafts";
export type DraftStatus = "restoring" | "saving" | "saved" | "unavailable";
export function usePersistentReviewDraft<T>(
  key: string | null,
  value: T,
  restore: (saved: T | null) => void,
  hasContent: (value: T) => boolean,
) {
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [status, setStatus] = useState<DraftStatus>("restoring");
  const callbacks = useRef({ restore, hasContent });
  callbacks.current = { restore, hasContent };
  const latest = useRef<{ key: string; value: T } | null>(null);
  const chain = useRef(Promise.resolve());
  const persist = useCallback((snapshot: { key: string; value: T }) => {
    setStatus("saving");
    const content = callbacks.current.hasContent(snapshot.value)
      ? snapshot.value
      : null;
    const revision = mirrorDraft(snapshot.key, content);
    const next = chain.current
      .catch(() => {})
      .then(() => writeDraft(snapshot.key, content, revision));
    chain.current = next;
    return next.then(
      () => {
        setStatus("saved");
        return true;
      },
      () => {
        setStatus("unavailable");
        return false;
      },
    );
  }, []);
  useEffect(() => {
    let active = true;
    setLoadedKey(null);
    if (!key) return;
    setStatus("restoring");
    void chain.current
      .catch(() => {})
      .then(() => readDraft<T>(key))
      .then((saved) => {
        if (!active) return;
        callbacks.current.restore(saved);
        setLoadedKey(key);
        setStatus("saved");
      })
      .catch(() => {
        if (!active) return;
        callbacks.current.restore(null);
        setLoadedKey(key);
        setStatus("unavailable");
      });
    return () => {
      active = false;
      if (latest.current?.key === key) void persist(latest.current);
    };
  }, [key, persist]);
  const ready = !key || loadedKey === key;
  if (key && ready) latest.current = { key, value };
  useEffect(() => {
    if (!key || !ready) return;
    const snapshot = { key, value };
    const timer = window.setTimeout(() => {
      void persist(snapshot);
    }, 450);
    return () => clearTimeout(timer);
  }, [key, ready, value, persist]);
  useEffect(() => {
    const flush = () => {
      if (latest.current) void persist(latest.current);
    };
    const hidden = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [persist]);
  const saveNow = useCallback(
    async () => {
      const snapshot = latest.current;
      if (!snapshot) return true;
      const hasDraft = callbacks.current.hasContent(snapshot.value);
      const saved = await persist(snapshot);
      return saved || !hasDraft;
    },
    [persist],
  );
  return { ready, status, saveNow };
}
