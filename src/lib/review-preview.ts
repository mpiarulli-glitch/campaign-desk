import type { ReviewQueueItem } from "./review-queue";

// The home preview keeps dated work visible. The full inbox and Next review
// retain their existing queue order and access rules.
export function reviewPreview(items: ReviewQueueItem[]) {
  const older = items.filter((row) => !row.dueOn && row.waitingDays >= 30);
  const recent = items
    .filter((row) => row.dueOn || row.waitingDays < 30)
    .sort(
      (a, b) =>
        Number(!!b.overdue) - Number(!!a.overdue) ||
        (a.dueOn || "9999").localeCompare(b.dueOn || "9999") ||
        a.waitingDays - b.waitingDays,
    );
  return { recent, older };
}
