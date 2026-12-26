"use client";
import { useEffect } from "react";
import { keyboardViewport } from "@/lib/keyboard-viewport";
export function ViewportInsets() {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const root = document.documentElement;
    const update = () => {
      const field = document.activeElement;
      const editing =
        field instanceof HTMLElement &&
        (field.matches(
          "textarea,input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit])",
        ) ||
          field.isContentEditable);
      const geometry = keyboardViewport({
        layoutHeight: window.innerHeight,
        visibleHeight: viewport.height,
        offsetTop: viewport.offsetTop,
        scale: viewport.scale,
        editing,
      });
      root.style.setProperty("--keyboard-inset", `${geometry.inset}px`);
      root.style.setProperty(
        "--visual-viewport-height",
        `${geometry.height}px`,
      );
      root.dataset.keyboardOpen = String(geometry.open);
    };
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    document.addEventListener("focusin", update);
    document.addEventListener("focusout", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
      document.removeEventListener("focusin", update);
      document.removeEventListener("focusout", update);
      root.style.removeProperty("--keyboard-inset");
      root.style.removeProperty("--visual-viewport-height");
      delete root.dataset.keyboardOpen;
    };
  }, []);
  return null;
}
