import {recordFailure,clearFailure} from "@/lib/failures";
import {carryOpenWork} from "@/lib/forecast-carry";
import {todayYmd} from "@/lib/cadence";
import {canPlanEmail} from "@/lib/forecast-planner";
import {plannerFields,loggedClients} from "@/lib/forecast-work";
import { asPerson, hasConnection, listProjectTodolists } from "@/lib/basecamp";
import { NextResponse } from "next/server";
import { isForecastAuthenticated, sessionUserSlug } from "@/lib/auth";
import {
  WEEKLY_CAPACITY_HOURS,
  createTask,
  getTask,
  getWeekNote,
  hasPlanUndo,
  isValidPerson,
  listPersonRecordingBookings,
  listTasksForPersonWeek,
  loggedHoursByDate,
  personLabel,
  reorderDayTasks,
  upsertWeekNote,
} from "@/lib/forecast";
import {
  forecastGoogleEnabled,
  googleStatusFor,
  pullGoogleMeetingsForWeek,
  pushForecastMeetingToGoogle,
} from "@/lib/forecast-google";
import { bookTypedMeetingOnBasecamp } from "@/lib/forecast-schedule";
import {
  forecastSyncHoursByDate,
  forecastSyncHoursForPerson,
  forecastSyncItemsForPerson,
} from "@/lib/forecast-sync";
import { parseTimeInput } from "@/lib/forecast-time";
import { addWeeks, currentWeek } from "@/lib/week";

type Params = { params: Promise<{ person: string }> };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function GET(request: Request, { params }: Params) {
  const { person } = await params;
  if (!(await isForecastAuthenticated(person))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!isValidPerson(person)) {
    return NextResponse.json({ error: "Unknown person" }, { status: 404 });
  }
  const url = new URL(request.url);
  const week = url.searchParams.get("week") || currentWeek();
  // Best-effort: a Google failure must not blank the week. Throttled so the
  // silent refetches after a checkbox tick do not hammer Calendar.
  if (forecastGoogleEnabled(person)) {
    const result=await pullGoogleMeetingsForWeek(person, week).catch(() => null);
    const subject="Google Calendar · "+person;
    if(!result?.ok)recordFailure({kind:"sync",subject,detail:"Meeting sync failed. Saved meetings are still shown.",hint:"Check the Google Calendar connection in Forecast."});
    else if(!result.skipped)clearFailure("sync",subject);
  }
  const tasks = listTasksForPersonWeek(person, week);
  const taskHours = tasks.reduce((sum, t) => sum + t.hours, 0);
  // SEO Ops totals come from the newest run. Version 2 derives them from
  // items, so they are added once here and not again from the day bars.
  const sync = forecastSyncHoursForPerson(person, week);
  const hours = Math.round((taskHours + sync.forecastHours) * 100) / 100;
  // Logged totals are keyed by the day the hours were written, not where the
  // task currently sits — so a Monday log still counts on Monday after a move.
  // Synced items stay in syncByDate. Folding them into loggedByDate would
  // count them twice, because the week gauge already adds syncTrackedHours.
  const loggedByDate = loggedHoursByDate(person, week, addWeeks(week, 1));
  const self = await sessionUserSlug();
  const fields = plannerFields(person, week);
  return NextResponse.json({
    person,
    label: personLabel(person),
    week,
    tasks: tasks.map(task => ({...task,...fields.get(task.id)})),
    ownForecast:self===person,
    canPlanEmail: canPlanEmail(self, person),
    clientLogs: loggedClients(person, week),
    hours,
    loggedByDate,
    syncItems: forecastSyncItemsForPerson(person, week),
    syncByDate: forecastSyncHoursByDate(person, week),
    syncTrackedHours: sync.trackedHours,
    syncForecastHours: sync.forecastHours,
    syncInternalHours: sync.internalHours,
    capacity: WEEKLY_CAPACITY_HOURS,
    allocationPct: Math.round((hours / WEEKLY_CAPACITY_HOURS) * 100),
    note: getWeekNote(person, week),
    canUndoPlan: hasPlanUndo(person, week),
    bookings: listPersonRecordingBookings(person),
    google: googleStatusFor(person, self === person),
  });
}

export async function PATCH(request: Request, { params }: Params) {
  const { person } = await params;
  if (!(await isForecastAuthenticated(person))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!isValidPerson(person)) {
    return NextResponse.json({ error: "Unknown person" }, { status: 404 });
  }
  const body = await request.json().catch(() => ({}));

  if (body.carryToday) {
    if (await sessionUserSlug() !== person) return NextResponse.json({error:"Only your own tasks can be moved."},{status:403});
    const date=todayYmd();
    if(body.carryToday!==date)return NextResponse.json({error:"Refresh the date."},{status:409});
    return NextResponse.json({moved:carryOpenWork(person,date)});
  }

  // { taskDate, order: [id, ...] } rearranges that day's list, and will move a
  // named task onto this date if it currently lives on another.
  if (Array.isArray(body.order)) {
    const taskDate = typeof body.taskDate === "string" ? body.taskDate : "";
    if (!DATE_RE.test(taskDate)) {
      return NextResponse.json({ error: "taskDate must be YYYY-MM-DD" }, { status: 400 });
    }
    const order = body.order.filter((id: unknown): id is string => typeof id === "string");
    if (order.length === 0) {
      return NextResponse.json({ error: "order must list at least one task" }, { status: 400 });
    }
    const ok = reorderDayTasks(person, taskDate, order);
    if (!ok) {
      return NextResponse.json({ error: "Could not reorder those tasks" }, { status: 400 });
    }
    return NextResponse.json({ ok: true });
  }

  const week = typeof body.week === "string" ? body.week : "";
  if (!DATE_RE.test(week)) {
    return NextResponse.json({ error: "week must be YYYY-MM-DD" }, { status: 400 });
  }
  const note = typeof body.note === "string" ? upsertWeekNote(person, week, body.note) : getWeekNote(person, week);
  return NextResponse.json({ note });
}

export async function POST(request: Request, { params }: Params) {
  const { person } = await params;
  if (!(await isForecastAuthenticated(person))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (!isValidPerson(person)) {
    return NextResponse.json({ error: "Unknown person" }, { status: 404 });
  }
  const body = await request.json().catch(() => ({}));
  const taskDate = typeof body.taskDate === "string" ? body.taskDate : "";
  if (!DATE_RE.test(taskDate)) {
    return NextResponse.json({ error: "taskDate must be YYYY-MM-DD" }, { status: 400 });
  }
  const hours = Number(body.hours);
  if (!Number.isFinite(hours) || hours <= 0) {
    return NextResponse.json({ error: "hours must be a positive number" }, { status: 400 });
  }
  const startRaw = typeof body.startTime === "string" ? body.startTime : "";
  const startTime = parseTimeInput(startRaw);
  if (startRaw.trim() && !startTime) {
    return NextResponse.json({ error: "startTime must be a time" }, { status: 400 });
  }
  const notes = typeof body.notes === "string" ? body.notes : "";
  const client = typeof body.client === "string" ? body.client : "";
  const kind = body.kind === "meeting" ? "meeting" : "work";
  let eventId =
    typeof body.basecampEventId === "string" ? body.basecampEventId : "";
  let projectId =
    typeof body.basecampProjectId === "string" ? body.basecampProjectId : "";
  // Optional: a client already chosen at add time can still write the calendar
  // entry immediately. Completing a typed meeting without one asks then.
  if (body.createScheduleEntry === true && !eventId.trim()) {
    const booked = await bookTypedMeetingOnBasecamp({
      person,
      taskDate,
      startTime,
      hours,
      title: notes,
      clientId: typeof body.clientId === "string" ? body.clientId : "",
      clientName: client,
      basecampProjectId: projectId,
    });
    if (!booked.ok) {
      return NextResponse.json(
        { error: booked.error, needsBasecamp: booked.needsBasecamp },
        { status: booked.status }
      );
    }
    eventId = booked.eventId;
    projectId = booked.projectId;
  }
  const listId = typeof body.basecampTodolistId === "string" ? body.basecampTodolistId.trim() : "";
  if (listId) {
    if (eventId || kind === "meeting" || body.basecampTodoId || body.basecampStepId ||
        !notes.trim() || !/^\d+$/.test(projectId) || !/^\d+$/.test(listId)) {
      return NextResponse.json({ error: "Choose a project and enter a task name for that list." }, { status: 400 });
    }
    if (!hasConnection(person) ||
        !(await listProjectTodolists(projectId, asPerson(person))).some(list => list.id === listId)) {
      return NextResponse.json({ error: "Cannot access that Basecamp list. Check the project and try again." }, { status: 409 });
    }
  }
  const task = createTask({
    person,
    taskDate,
    client,
    notes,
    hours,
    color: typeof body.color === "string" ? body.color : undefined,
    // Present only when the task text came from the Basecamp todo picker.
    basecampTodoId: typeof body.basecampTodoId === "string" ? body.basecampTodoId : "",
    // Present as well when the picked item was a subtask, in which case
    // basecampTodoId is its parent to-do — see createTask.
    basecampStepId: typeof body.basecampStepId === "string" ? body.basecampStepId : "",
    basecampProjectId: projectId,
    basecampTodolistId: listId,
    // Present instead when it came from the meeting picker, or after a typed
    // meeting was written onto that project's Basecamp calendar.
    basecampEventId: eventId,
    kind: eventId || kind === "meeting" ? "meeting" : "work",
    startTime,
  });
  if (task.kind === "meeting") {
    await pushForecastMeetingToGoogle(task).catch(() => null);
    return NextResponse.json({ task: getTask(task.id) || task }, { status: 201 });
  }
  return NextResponse.json({ task }, { status: 201 });
}
