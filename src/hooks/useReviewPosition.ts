"use client";
import { useEffect, useRef } from "react";
import { readReviewResume } from "@/lib/review-drafts";
export function useReviewPosition(
  key: string | null,
  value: { emailId: string; variant: "a" | "b"; focus: boolean },
) {
  const latest = useRef(value);
  latest.current = value;
  const { emailId, variant, focus } = value;
  useEffect(() => {
    if (!key) return;
    const saved = readReviewResume(key);
    let restored = !saved?.scroll;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const persist = () => {
      if (!restored) return;
      try {
        localStorage.setItem(
          key,
          JSON.stringify({
            ...readReviewResume(key),
            ...latest.current,
            scroll: window.scrollY,
          }),
        );
      } catch {
        /* Storage warning is handled by draft protection. */
      }
    };
    const restore = () => {
      if (restored || !saved) return;
      if (
        document.documentElement.scrollHeight - innerHeight >=
        saved.scroll - 2
      ) {
        window.scrollTo({ top: saved.scroll, behavior: "instant" });
        restored = true;
      }
    };
    const stop = () => {
      restored = true;
    };
    const observer = new ResizeObserver(restore);
    observer.observe(document.body);
    const onScroll = () => {
      clearTimeout(timer);
      timer = setTimeout(persist, 200);
    };
    const giveUp = setTimeout(() => {
      if (!restored && saved) {
        window.scrollTo(0, saved.scroll);
        restored = true;
      }
    }, 5000);
    restore();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("pagehide", persist);
    window.addEventListener("pointerdown", stop, { once: true });
    window.addEventListener("wheel", stop, { once: true, passive: true });
    return () => {
      persist();
      clearTimeout(timer);
      clearTimeout(giveUp);
      observer.disconnect();
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("pagehide", persist);
      window.removeEventListener("pointerdown", stop);
      window.removeEventListener("wheel", stop);
    };
  }, [key]);
  useEffect(() => {
    if (!key) return;
    try {
      localStorage.setItem(
        key,
        JSON.stringify({
          ...readReviewResume(key),
          emailId,
          variant,
          focus,
          scroll: readReviewResume(key)?.scroll || 0,
        }),
      );
    } catch {
      /* Device storage can be unavailable. */
    }
  }, [key, emailId, variant, focus]);
}
