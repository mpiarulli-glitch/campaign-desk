import { getDb } from "./db";
import { forecastPickerProjectId } from "./basecamp-clients";
import { getRevClient } from "./revenue";
import { buildLifecycleHub } from "./lifecycle-hub";
import { withDeskCounts } from "./lifecycle-hub-desk-count";
import { createTask, getTask } from "./forecast";
import { basecampTodoAppUrl } from "./basecamp";
import {
  canPlanEmail,
  repeatDates,
  offsetDay,
  type Priority,
  type WorkItem,
  type Repeat,
} from "./forecast-planner";
import { parseWeekStart, addWeeks } from "./week";

export function plannerFields(person: string, week: string) {
  const rows = getDb()
    .prepare(
      `SELECT t.id,p.importance,p.deadline,p.cadence,t.basecamp_project_id project,t.basecamp_todo_id todo
    FROM forecast_tasks t LEFT JOIN forecast_planning p ON p.task_id=t.id
    WHERE t.person=? AND t.task_date>=? AND t.task_date<?`,
    )
    .all(person, week, addWeeks(week, 1)) as {
    id: string;
    importance: Priority;
    deadline: string;
    cadence: Repeat;
    project: string;
    todo: string;
  }[];
  return new Map(
    rows.map((r) => [
      r.id,
      {
        importance: r.importance || "medium",
        deadline: r.deadline || "",
        cadence: r.cadence || "once",
        todoUrl: basecampTodoAppUrl(r.project, r.todo),
      },
    ]),
  );
}

export function loggedClients(person: string, week: string) {
  return getDb()
    .prepare(
      `SELECT l.logged_date date,t.client client,SUM(l.hours) hours FROM forecast_time_logs l
    JOIN forecast_tasks t ON t.id=l.task_id WHERE l.person=? AND l.logged_date>=? AND l.logged_date<?
    GROUP BY l.logged_date,t.client`,
    )
    .all(person, week, addWeeks(week, 1));
}

export function emailWork(self: string | null, person: string, period: string) {
  if (!canPlanEmail(self, person)) throw new Error("Access denied.");
  const rows = getDb()
    .prepare(
      `SELECT p.hub_key key,COUNT(*) count FROM forecast_planning p
    JOIN forecast_tasks t ON t.id=p.task_id WHERE t.person=? AND p.hub_key<>'' AND t.completed=0 GROUP BY p.hub_key`,
    )
    .all(person) as { key: string; count: number }[];
  const booked = new Map(rows.map((r) => [r.key, r.count]));
  const items: (WorkItem & { clientId: string })[] = [];
  for (const c of withDeskCounts(buildLifecycleHub(period)).clients) {
    if (c.emailOwner !== person) continue;
    const add = (key: string, title: string, due: string, remaining = 1) =>
      items.push({
        clientId: c.id,
        key,
        client: c.name,
        title,
        due,
        remaining,
        booked: booked.get(key) || 0,
      });
    if (c.quota > c.delivered)
      add(
        "email:" + period + ":" + c.id,
        "Email campaign",
        "",
        c.quota - c.delivered,
      );
    for (const todo of [
      ...c.automations,
      ...c.deliverables,
      ...c.launch.todos,
    ]) {
      if (todo.status === "open")
        add("item:" + todo.id, todo.title, todo.dueDate || "");
    }
  }
  return items;
}

export type PlanInput = {
  id?: string;
  client?: string;
  notes?: string;
  hours?: number;
  date?: string;
  deadline?: string;
  importance?: Priority;
  cadence?: Repeat;
  count?: number;
  hubKey?: string;
  period?: string;
  clientId?: string;
};

export function savePlan(
  person: string,
  self: string | null,
  input: PlanInput,
) {
  const db = getDb();
  return db.transaction(() => {
    const {
      importance = "medium",
      deadline = "",
      date = "",
      cadence = "once",
      count = 1,
      hours = 1,
      hubKey = "",
    } = input;
    if (
      !["high", "medium", "low"].includes(importance) ||
      typeof deadline !== "string" ||
      (deadline && !parseWeekStart(deadline))
    )
      throw new Error("Check the deadline or priority.");
    if (input.id) {
      const task = getTask(input.id);
      if (!task || task.person !== person) throw new Error("Task unavailable.");
      db.prepare(
        `INSERT INTO forecast_planning(task_id,importance,deadline) VALUES(?,?,?)
        ON CONFLICT(task_id) DO UPDATE SET importance=excluded.importance, deadline=excluded.deadline`,
      ).run(task.id, importance, deadline);
      return [task.id];
    }
    let client = input.client?.trim() || "";
    let notes = input.notes?.trim() || "";
    const id = input.clientId || "";
    const matched = id ? getRevClient(id) : null;
    let project =
      matched && matched.name === client
        ? matched.basecamp_project_id
        : forecastPickerProjectId(id) || "";
    if (
      !Number.isFinite(hours) ||
      hours <= 0 ||
      hours > 24 ||
      (project && !/^\d+$/.test(project))
    )
      throw new Error("Check the project and hours (up to 24).");
    const dates = repeatDates(date, cadence, count);
    let due = deadline;
    if (hubKey) {
      const period = input.period || "";
      if (
        !canPlanEmail(self, person) ||
        !/^\d{4}-(0[1-9]|1[0-2])$/.test(period) ||
        cadence !== "once"
      )
        throw new Error("Invalid Hub request.");
      const item = emailWork(self, person, period).find(
        (w) => w.key === hubKey,
      );
      if (!item || item.booked >= item.remaining)
        throw new Error(
          "Already scheduled or no longer outstanding. Refresh the Hub list.",
        );
      client = item.client;
      notes = item.title;
      due = item.due;
      project = getRevClient(item.clientId)?.basecamp_project_id || "";
    }
    if (!notes || notes.length > 999 || client.length > 300)
      throw new Error("Enter a task name of up to 999 characters.");
    const insert = db.prepare(
      "INSERT INTO forecast_planning(task_id,importance,deadline,cadence,hub_key) VALUES(?,?,?,?,?)",
    );
    const delta = due
      ? Math.round((Date.parse(due) - Date.parse(date)) / 86400000)
      : 0;
    return dates.map((taskDate) => {
      const task = createTask({
        person,
        taskDate,
        notes,
        client,
        hours,
        basecampProjectId: project,
      });
      insert.run(
        task.id,
        importance,
        due ? offsetDay(taskDate, delta) : "",
        cadence,
        hubKey,
      );
      return task.id;
    });
  })();
}
