import type { SalesData, SalesRow } from "./model";
export type BoardMetric = "dials" | "booked" | "wonCount" | "wonValue";
export function rankedReps(
  rows: SalesRow[],
  available: SalesData["available"],
  metric: BoardMetric,
) {
  const source =
    metric === "dials"
      ? "calls"
      : metric === "booked"
        ? "appointments"
        : "opportunities";
  return rows
    .map((row) => ({
      row,
      value:
        available[source] &&
        (metric === "booked" ? !!row.rep.calendarId : !!row.rep.userId)
          ? row.current[metric]
          : null,
    }))
    .sort(
      (a, b) =>
        (b.value ?? -1) - (a.value ?? -1) ||
        a.row.rep.name.localeCompare(b.row.rep.name),
    )
    .map((entry, _, all) => ({
      ...entry,
      rank:
        entry.value === null || entry.value === 0
          ? null
          : 1 +
            all.filter((x) => x.value !== null && x.value > entry.value!)
              .length,
    }));
}
