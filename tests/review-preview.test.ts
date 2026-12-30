import test from "node:test";
import assert from "node:assert/strict";
import { reviewPreview } from "../src/lib/review-preview";
import type { ReviewQueueItem } from "../src/lib/review-queue";

test("home keeps deadlines visible and separates old undated work without changing the queue", () => {
  const items = [
    { waitingDays: 101 },
    { waitingDays: 12 },
    { waitingDays: 30 },
    { waitingDays: 1 },
    { waitingDays: 67, dueOn: "2026-12-29" },
    { waitingDays: 42, dueOn: "2026-12-23", overdue: true },
  ].map(
    (item, id) =>
      ({
        overdue: false,
        dueOn: null,
        ...item,
        id: String(id),
      }) as ReviewQueueItem,
  );
  const { recent, older } = reviewPreview(items);
  assert.deepEqual(
    recent.map((r) => r.id),
    ["5", "4", "3", "1"],
  );
  assert.deepEqual(
    older.map((r) => r.id),
    ["0", "2"],
  );
  assert.equal(items[0].id, "0");
});
