import { parseWeekStart } from "./week";

export type Priority = "high" | "medium" | "low";
export type Repeat = "once" | "weekly" | "monthly";
export type WorkItem = {
  key: string;
  client: string;
  title: string;
  due: string;
  remaining: number;
  booked: number;
};
export type PlanFields = {
  importance?: Priority;
  deadline?: string;
  cadence?: Repeat;
  todoUrl?: string;
};

export function canPlanEmail(self: string | null, person: string) {
  return (
    self === person && (person === "michael" || person === "kristine_turner")
  );
}

export function offsetDay(date: string, n: number) {
  const d = new Date(date + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function repeatDates(first: string, repeat: Repeat, count: number) {
  if (
    !parseWeekStart(first) ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > 52 ||
    !["once", "weekly", "monthly"].includes(repeat)
  )
    throw new Error("Check the date and number of occurrences.");
  const [year, month, day] = first.split("-").map(Number);
  return Array.from({ length: repeat === "once" ? 1 : count }, (_, i) => {
    if (repeat !== "monthly") return offsetDay(first, i * 7);
    const last = new Date(Date.UTC(year, month + i, 0)).getUTCDate();
    return new Date(Date.UTC(year, month - 1 + i, Math.min(day, last)))
      .toISOString()
      .slice(0, 10);
  });
}

export function parseQuick(
  text: string,
  today: string,
  selected: string,
  clients: { name: string }[],
) {
  let notes = text.trim();
  const duration = notes.match(
    /(?:^|\s)(\d*\.?\d+)\s*(hours?|hrs?|h|minutes?|mins?|m)\b/i,
  );
  const hours = duration
    ? Number(duration[1]) / (/^m/i.test(duration[2]) ? 60 : 1)
    : 1;
  if (duration) notes = notes.replace(duration[0], " ");
  const when = notes
    .match(
      /\b(today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{4}-\d{2}-\d{2})\b/i,
    )?.[0]
    .toLowerCase();
  let date = selected;
  if (when) {
    const weekday = [
      "sunday",
      "monday",
      "tuesday",
      "wednesday",
      "thursday",
      "friday",
      "saturday",
    ].indexOf(when);
    if (weekday >= 0)
      date = offsetDay(
        today,
        (weekday - new Date(today + "T12:00:00Z").getUTCDay() + 7) % 7,
      );
    else if (when === "today" || when === "tomorrow")
      date = offsetDay(today, when === "today" ? 0 : 1);
    else if (parseWeekStart(when)) date = when;
    notes = notes.replace(new RegExp("\\b" + when + "\\b", "i"), " ");
  }
  const words = notes
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  const matches = clients
    .map((c) => {
      const parts = c.name
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean);
      let n = parts.length;
      while (
        n > 0 &&
        !(" " + words.join(" ") + " ").includes(
          " " + parts.slice(0, n).join(" ") + " ",
        )
      )
        n--;
      return { name: c.name, score: n === parts.length || n >= 2 ? n : 0 };
    })
    .sort((a, b) => b.score - a.score);
  const client =
    matches[0]?.score && matches[0].score !== matches[1]?.score
      ? matches[0].name
      : "";
  return {
    client,
    notes: notes.replace(/\s+/g, " ").trim(),
    date,
    hours: Math.round(hours * 100) / 100,
  };
}
