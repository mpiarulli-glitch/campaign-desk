import { getDb } from "./db";
import { PRODUCTION_PREDICATE } from "./calendar";
import { rowOmitsArchivedClient } from "./active-clients";
import { listVideographers, formatUnavailableWeekdays } from "./videographers";
import { listRevClients } from "./revenue";
import { todayYmd } from "./cadence";

export function shiftMonth(month: string, delta: number) {
  return new Date(Date.UTC(+month.slice(0, 4), +month.slice(5) - 1 + delta, 1))
    .toISOString()
    .slice(0, 7);
}
type Shoot = {
  id: string;
  client_id: string | null;
  client_name: string;
  send_date: string;
  send_time: string;
  status: string;
};
export function teamMonth(input?: string) {
  const today = todayYmd();
  const month =
    input && /^20\d\d-(0[1-9]|1[0-2])$/.test(input) ? input : today.slice(0, 7);
  const clients = listRevClients(true);
  const people = listVideographers(true);
  const assignments = new Map(clients.map((c) => [c.id, c.videographer_id]));
  const names = new Map(people.map((p) => [p.id, p.name]));
  const rows = getDb()
    .prepare(
      `SELECT s.id,s.client_id,s.client_name,s.send_date,s.send_time,s.status
 FROM scheduled_sends s WHERE s.cancelled_at IS NULL AND ${PRODUCTION_PREDICATE}
 AND ${rowOmitsArchivedClient("s.client_id", "s.client_name")}
 AND s.send_date>=? AND s.send_date<? ORDER BY s.send_date,s.send_time,s.client_name`,
    )
    .all(month + "-01", shiftMonth(month, 1) + "-01") as Shoot[];
  const owner = (id: string) => {
    const v = assignments.get(id);
    return v && names.has(v) ? v : "unassigned";
  };
  const shoots = rows.map((r) => {
    const person = owner(r.client_id || "");
    const stage =
      r.status === "requested"
        ? "Requested"
        : r.status === "sent"
          ? "Completed"
          : r.send_date < today
            ? "Past date"
            : r.status === "planned"
              ? "Planned"
              : "Booked";
    return { ...r, person, name: names.get(person) || "Unassigned", stage };
  });
  const team = [
    ...people
      .filter(
        (p) =>
          p.active ||
          shoots.some((s) => s.person === p.id) ||
          clients.some(
            (c) =>
              c.active && c.production_enrolled && c.videographer_id === p.id,
          ),
      )
      .map((p) => ({
        id: p.id,
        name: p.name,
        availability: p.active ? formatUnavailableWeekdays(p) : "Inactive",
      })),
    { id: "unassigned", name: "Unassigned", availability: "No videographer" },
  ].map((p) => {
    const accounts = clients
      .filter((c) => c.active && c.production_enrolled && owner(c.id) === p.id)
      .map((c) => c.name);
    const assigned = shoots.filter((s) => s.person === p.id);
    return { ...p, accounts, assigned };
  });
  return { today, month, shoots, team };
}
