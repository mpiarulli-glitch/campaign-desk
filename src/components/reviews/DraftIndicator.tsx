"use client";
import { useEffect, useState } from "react";
import type { DraftStatus } from "@/hooks/usePersistentReviewDraft";
export function DraftIndicator({
  status,
  hasDraft,
}: {
  status: DraftStatus;
  hasDraft: boolean;
}) {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return (
    <p className="review-draft-status" role="status">
      {!online ? "You're offline. Keep writing; send when reconnected. · " : ""}
      {status === "restoring"
        ? "Restoring your draft…"
        : status === "unavailable"
          ? "Draft storage is unavailable. Keep this tab open to avoid losing unsent notes."
          : status === "saving"
            ? "Saving draft…"
            : hasDraft
              ? "Draft saved on this device"
              : "Draft protection is on"}
    </p>
  );
}
