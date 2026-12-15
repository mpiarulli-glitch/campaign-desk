import { NextResponse } from "next/server";
import { isForecastAuthenticated } from "@/lib/auth";
import {
  asPerson,
  basecampConnected,
  completeTodo,
  createTimeEntry,
  ensureForecastTodo,
  hasConnection,
  setForecastStepCompletion,
  uncompleteTodo,
} from "@/lib/basecamp";
import {
  deleteTask,
  getTask,
  linkTaskBasecamp,
  personLabel,
  recordTimeEntry,
  startTimer,
  stopTimer,
  updateTask,
  type ForecastTask,
} from "@/lib/forecast";
import { ensureMeetingOnBasecamp } from "@/lib/forecast-schedule";
import { parseTimeInput } from "@/lib/forecast-time";
import { isForecastMeeting, resolveLogTimeDate } from "@/lib/forecast-timer";

type Params = { params: Promise<{ person: string; id: string }> };

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Completion and time logging can arrive together. Share creation and save
// the recording before either follow-up write so retries use the same to-do.
const pending = new Map<string, Promise<string>>();
function recordingFor(task: ForecastTask): Promise<string> {
  const active = pending.get(task.id);
  if (active) return active;
  const creation = (async () => {
    const current = getTask(task.id);
    if (!current || isForecastMeeting(current)) return "";
    if (current.basecamp_todo_id) return current.basecamp_todo_id;
    const created = await ensureForecastTodo(
      current.basecamp_project_id,
      current.notes || current.client || personLabel(current.person),
      asPerson(current.person),
      current.basecamp_todolist_id
    );
    if (!created) return "";
    updateTask(current.id, { basecampTodoId: created.id });
    return created.id;
  })().finally(() => pending.delete(task.id));
  pending.set(task.id, creation);
  return creation;
}

/**
 * Log time against whatever Basecamp recording the row is linked to: a todo for
 * work, or a schedule entry for a meeting. Either way the hours land on that
 * project's timesheet, which is most of the point of booking a meeting here.
 *
 * A task typed by hand instead of picked from the todo list has no recording
 * of its own yet — it only carries the project it belongs to. In that case a
 * shadow todo is created in that project's "Forecast" list so there's something
 * real to attach the hours to, same as picking an existing todo would have given
 * us. It is only ticked off if the forecast row itself is done.
 *
 * A subtask row logs against its parent to-do: a Kanban::Step takes no timesheet
 * entries of its own, so basecamp_todo_id already holds the parent and this needs
 * no special case.
 *
 * Time can be logged before the work is finished, and more than once — an hour
 * this morning and two this afternoon are two entries that add up on the row.
 * Each call still has to be asked for explicitly, because hours land on a
 * client-visible timesheet and can't be un-sent.
 */
async function logTime(
  taskId: string,
  person: string,
  hours: number,
  logTimeDate?: unknown
): Promise<{ status: number; body: Record<string, unknown> }> {
  let task = getTask(taskId);
  if (!task) return { status: 404, body: { error: "Not found" } };
  if (!(hours > 0)) {
    return { status: 400, body: { error: "hours must be a positive number" } };
  }
  const date = resolveLogTimeDate(logTimeDate, task.task_date);
  if (!date) {
    return { status: 400, body: { error: "logTimeDate must be YYYY-MM-DD" } };
  }
  if (!basecampConnected()) {
    return { status: 400, body: { error: "Basecamp isn't connected." } };
  }
  // The whole point of logging time is that it lands under the right name, so
  // this refuses rather than falling back to the service token and crediting the
  // hours to whoever connected the app.
  if (!hasConnection(person)) {
    return {
      status: 409,
      body: {
        error:
          "Connect your own Basecamp account first, so these hours are logged as you.",
        needsBasecamp: true,
      },
    };
  }

  // At most one of these is ever set on a picked/booked row (see createTask).
  // Meetings log against the schedule entry. Never invent a shadow todo for
  // them — that is what forced picking a to-do when completing a typed meeting.
  let recordingId = task.basecamp_todo_id || task.basecamp_event_id;
  if (!recordingId && isForecastMeeting(task)) {
    return {
      status: 400,
      body: {
        error: "Pick which client this meeting was for so it can go on that Basecamp calendar.",
      },
    };
  }
  if (!recordingId && task.basecamp_project_id) {
    recordingId = await recordingFor(task);
    if (!recordingId) {
      return { status: 502, body: { error: "Could not create the Basecamp to-do in the requested list." } };
    }
    task = getTask(taskId) || task;
    // Best-effort mirror of the local state. Only closed when the row is
    // actually done — logging time partway through leaves the shadow todo open
    // so Basecamp doesn't show finished work that isn't.
    if (task.completed) {
      await completeTodo(task.basecamp_project_id, recordingId, asPerson(person));
    }
  }
  if (!recordingId) {
    return {
      status: 400,
      body: { error: "That row isn't linked to a Basecamp project, so there's nothing to log time against." },
    };
  }

  const result = await createTimeEntry(
    recordingId,
    {
      date,
      hours,
      // The name is no longer needed as a prefix now that Basecamp attributes the
      // entry to them, so the description is just what the time went on.
      description: task.notes || task.client || personLabel(person),
    },
    asPerson(person)
  );
  if (!result.ok) {
    return { status: 502, body: { error: result.error || "Could not log time to Basecamp." } };
  }
  // Recorded only after Basecamp accepts, so a failed write leaves the task
  // loggable rather than looking done. Adds to whatever was logged before.
  // Same date as Basecamp, so a backdated entry counts on that day here too.
  const updated = recordTimeEntry(taskId, hours, result.entryId || "", date);
  return { status: 200, body: { task: updated, entryId: result.entryId, appUrl: result.appUrl } };
}

// Serialize finish requests for the same row. The saved hours also guard
// against a stale browser replay after time succeeds but completion fails.
const finishing = new Set<string>();

async function finishSelected(task: ForecastTask, input: Record<string, unknown>) {
  const { id, person } = task;
  const fail = (error: string, status = 409) => NextResponse.json({error}, {status});
  if (finishing.has(id)) return fail("Already submitting this task.");
  if (task.completed || task.timer_started_at || isForecastMeeting(task) ||
      !task.basecamp_project_id || task.task_date !== input.date ||
      task.actual_hours !== input.logged || task.basecamp_todo_id !== input.todo ||
      task.basecamp_step_id !== input.step || task.basecamp_project_id !== input.project) {
    return fail("Task changed or unavailable. Refresh and review it again.");
  }
  const hours = input.hours;
  if (typeof hours !== "number" || !Number.isFinite(hours) || hours < 0 || hours > 24 ||
      Math.round(hours * 100) / 100 !== hours ||
      (!hours && !(task.actual_hours > 0 && task.basecamp_todo_id))) {
    return fail("Check the additional hours.", 400);
  }
  if (!basecampConnected() || !hasConnection(person)) return fail("Connect your Basecamp account first.");
  finishing.add(id);
  let logged = false;
  try {
    if (hours) {
      const result = await logTime(id, person, hours, task.task_date);
      if (result.status !== 200) return NextResponse.json(result.body, {status: result.status});
      logged = true;
    }
    const row = getTask(id);
    if (!row?.basecamp_todo_id || row.person !== person ||
        row.basecamp_project_id !== task.basecamp_project_id ||
        row.basecamp_step_id !== task.basecamp_step_id ||
        (task.basecamp_todo_id && row.basecamp_todo_id !== task.basecamp_todo_id)) {
      return fail("Check the recorded time and Basecamp link before retrying.");
    }
    const result = row.basecamp_step_id
      ? await setForecastStepCompletion(row.basecamp_project_id, row.basecamp_step_id, true, asPerson(person))
      : await completeTodo(row.basecamp_project_id, row.basecamp_todo_id, asPerson(person));
    if (!result.ok) return fail("Time saved. Could not close in Basecamp. Retry with zero additional hours.", 502);
    updateTask(id, {completed:true});
    return NextResponse.json({closed:true});
  } catch {
    return fail(logged ? "Time saved. Check completion in Basecamp." : "Could not confirm the update. Check Basecamp before retrying.", 502);
  } finally {
    finishing.delete(id);
  }
}

export async function PATCH(request: Request, { params }: Params) {
  const { person, id } = await params;
  if (!(await isForecastAuthenticated(person))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const existing = getTask(id);
  if (!existing || existing.person !== person) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const body = await request.json().catch(() => ({}));

  if (body?.finishSelected) return finishSelected(existing, body.finishSelected);
  if (finishing.has(id)) return NextResponse.json({error:"Task is being submitted."}, {status:409});

  async function bookMeetingIfNeeded(task: ForecastTask) {
    if (task.basecamp_event_id) return { ok: true as const, task };
    if (!isForecastMeeting(task) && body.createScheduleEntry !== true) {
      return { ok: true as const, task };
    }
    return ensureMeetingOnBasecamp({
      task,
      person,
      clientId: typeof body.clientId === "string" ? body.clientId : "",
      clientName: typeof body.client === "string" ? body.client : task.client,
      basecampProjectId:
        typeof body.basecampProjectId === "string"
          ? body.basecampProjectId
          : task.basecamp_project_id,
    });
  }

  // { logTimeHours: 1.5 } is its own action, not a field update.
  if (body.logTimeHours !== undefined) {
    // Typed meetings name a client here, get a calendar entry, then log hours
    // against that event. Work rows still pick a todo. Never attach a todo to
    // a meeting — completing one must not turn it into a work item.
    const meeting = isForecastMeeting(existing) || body.createScheduleEntry === true;
    if (meeting) {
      const booked = await bookMeetingIfNeeded(existing);
      if (!booked.ok) {
        return NextResponse.json(
          { error: booked.error, needsBasecamp: booked.needsBasecamp },
          { status: booked.status }
        );
      }
    } else {
      const todoId =
        typeof body.basecampTodoId === "string" ? body.basecampTodoId.trim() : "";
      const projectId =
        typeof body.basecampProjectId === "string"
          ? body.basecampProjectId.trim()
          : "";
      const stepId =
        typeof body.basecampStepId === "string" ? body.basecampStepId.trim() : "";
      if (
        todoId &&
        projectId &&
        !existing.basecamp_todo_id &&
        !existing.basecamp_event_id
      ) {
        linkTaskBasecamp(id, todoId, projectId, stepId);
      }
    }
    const { status, body: out } = await logTime(
      id,
      person,
      Number(body.logTimeHours),
      body.logTimeDate
    );
    return NextResponse.json(out, { status });
  }

  // Completing a typed meeting can add it to the Basecamp calendar without
  // also logging hours (Skip on the finish card, after picking a client).
  if (body.createScheduleEntry === true) {
    const booked = await bookMeetingIfNeeded(existing);
    if (!booked.ok) {
      return NextResponse.json(
        { error: booked.error, needsBasecamp: booked.needsBasecamp },
        { status: booked.status }
      );
    }
    return NextResponse.json({ task: booked.task, basecamp: { synced: true } });
  }

  // { timer: "start" | "stop" } is its own action too. Purely local: the timer
  // measures time, and sending those hours to Basecamp stays a separate,
  // deliberate step via logTimeHours.
  if (body.timer === "start" || body.timer === "stop") {
    if (body.timer === "stop") {
      return NextResponse.json({ task: stopTimer(id) });
    }
    const { task: started, stopped } = startTimer(person, id);
    if (!started) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }
    // Names whichever timer had to give way once the running cap is hit, so the
    // page can say so rather than leaving someone to notice it quietly stopped.
    return NextResponse.json({
      task: started,
      stopped: stopped ? { id: stopped.id, notes: stopped.notes, client: stopped.client } : null,
    });
  }

  if (body.taskDate !== undefined && !DATE_RE.test(body.taskDate)) {
    return NextResponse.json({ error: "taskDate must be YYYY-MM-DD" }, { status: 400 });
  }
  if (body.hours !== undefined) {
    const hours = Number(body.hours);
    if (!Number.isFinite(hours) || hours <= 0) {
      return NextResponse.json({ error: "hours must be a positive number" }, { status: 400 });
    }
  }
  if (typeof body.startTime === "string") {
    const startTime = parseTimeInput(body.startTime);
    if (body.startTime.trim() && !startTime) {
      return NextResponse.json({ error: "startTime must be a time" }, { status: 400 });
    }
  }
  // Explicit list choices are fulfilled even when no hours are logged.
  if (body.completed === true && !existing.completed && existing.basecamp_todolist_id &&
      !existing.basecamp_todo_id && !isForecastMeeting(existing)) {
    if (!basecampConnected() || !hasConnection(person)) {
      return NextResponse.json({ error: "Connect Basecamp before completing this task." }, { status: 409 });
    }
    const recording = await recordingFor(existing);
    if (!recording) {
      return NextResponse.json({ error: "Could not add the task to the selected Basecamp list. Check access and retry." }, { status: 502 });
    }
    existing.basecamp_todo_id = recording;
  }
  const task = updateTask(id, {
    taskDate: typeof body.taskDate === "string" ? body.taskDate : undefined,
    client: typeof body.client === "string" ? body.client : undefined,
    notes: typeof body.notes === "string" ? body.notes : undefined,
    hours: body.hours !== undefined ? Number(body.hours) : undefined,
    completed: typeof body.completed === "boolean" ? body.completed : undefined,
    color: typeof body.color === "string" ? body.color : undefined,
    startTime: typeof body.startTime === "string" ? body.startTime : undefined,
  });

  // Mirror a completion flip onto the linked Basecamp todo. The forecast row is
  // already saved, so a Basecamp failure is reported alongside the task rather
  // than failing the request — the local plan shouldn't depend on Basecamp being
  // reachable.
  let basecamp:
    | { synced: boolean; error?: string; needsBasecamp?: boolean }
    | undefined;
  const flipped =
    typeof body.completed === "boolean" &&
    Boolean(existing.completed) !== body.completed;
  const linkedRecording = existing.basecamp_step_id || existing.basecamp_todo_id;
  if (flipped && linkedRecording && existing.basecamp_project_id) {
    if (!basecampConnected()) {
      basecamp = { synced: false, error: "Basecamp isn't connected" };
    } else if (!hasConnection(person)) {
      // The local tick is already saved. Not mirroring it is better than
      // mirroring it under the wrong name, and the message says what to do.
      basecamp = {
        synced: false,
        error: "Connect your Basecamp account so this shows as your tick",
        needsBasecamp: true,
      };
    } else {
      // A subtask row ticks the subtask. Closing its parent to-do instead would
      // close every sibling subtask along with it.
      const result = existing.basecamp_step_id
        ? await setForecastStepCompletion(
            existing.basecamp_project_id,
            existing.basecamp_step_id,
            body.completed,
            asPerson(person)
          )
        : body.completed
          ? await completeTodo(
              existing.basecamp_project_id,
              existing.basecamp_todo_id,
              asPerson(person)
            )
          : await uncompleteTodo(
              existing.basecamp_project_id,
              existing.basecamp_todo_id,
              asPerson(person)
            );
      basecamp = { synced: result.ok, error: result.error };
    }
  }
  return NextResponse.json({ task, basecamp });
}

export async function DELETE(_request: Request, { params }: Params) {
  const { person, id } = await params;
  if (!(await isForecastAuthenticated(person))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const existing = getTask(id);
  if (!existing || existing.person !== person) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const ok = deleteTask(id);
  if (!ok) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
