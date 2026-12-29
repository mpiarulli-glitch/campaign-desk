"use client";

import { createPortal } from "react-dom";
import {
  useImperativeHandle,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  parseQuick,
  offsetDay,
  type PlanFields,
  type WorkItem,
  type Priority,
  type Repeat,
} from "@/lib/forecast-planner";
import {
  formatTracked,
  trackedSeconds,
  isRunning,
  isForecastMeeting,
  shouldAskToLogOnComplete,
  trackedHours,
} from "@/lib/forecast-timer";
import { periodLabel, shiftPeriod } from "@/lib/period";
import { DAILY_CAPACITY_HOURS as capacity } from "@/lib/forecast-capacity";
import { parseWeekStart } from "@/lib/week";
import type { ForecastSyncItemView } from "@/lib/forecast-sync-view";

type Row = PlanFields & {
  id: string;
  task_date: string;
  client: string;
  notes: string;
  hours: number;
  completed: number;
  tracked_seconds: number;
  timer_started_at: string;
  actual_hours: number;
  basecamp_time_entry_id: string;
  basecamp_project_id: string;
  basecamp_todo_id: string;
  basecamp_step_id: string;
  basecamp_todolist_id?: string;
  basecamp_event_id: string;
  kind?: string;
  start_time: string;
};
type Client = { id: string; name: string };
type Log = { client: string; date: string; hours: number };
type Brief = Pick<Row, "id" | "notes" | "client" | "hours">;
const hours = (n: number) => Number(n.toFixed(2)) + "h";
const dateLabel = (date: string) =>
  new Date(date + "T12:00:00").toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    weekday: "short",
  });
const ranks = { high: 0, medium: 1, low: 2 };

function Sheet({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = ref.current!;
    node.showModal();
    return () => node.close();
  }, []);
  return createPortal(
    <dialog
      ref={ref}
      className="fp fp-sheet"
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <header>
        <h2>{title}</h2>
        <button type="button" aria-label="Close" onClick={close}>
          ×
        </button>
      </header>
      {children}
    </dialog>,
    document.body,
  );
}

async function request(url: string, body?: object) {
  const res = await fetch(
    url,
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      : { cache: "no-store" },
  );
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || "Please retry.");
  return json;
}
type Choice = {
  client: string;
  notes: string;
  hours: number;
  date: string;
  importance: Priority;
  deadline: string;
  cadence: Repeat;
  count: number;
};
function blank(date: string): Choice {
  return {
    client: "",
    notes: "",
    hours: 1,
    date,
    importance: "medium",
    deadline: "",
    cadence: "once",
    count: 4,
  };
}

export function Planner<T extends Row>({
  own,
  actions,
  isToday,
  person,
  week,
  today,
  tasks,
  clients,
  now,
  sync,
  logs,
  canEmail,
  refresh,
  move,
  timer,
  complete,
  log,
}: {
  own?:boolean;
  actions: React.Ref<(task: T) => void>;
  isToday: boolean;
  person: string;
  week: string;
  today: string;
  tasks: T[];
  clients: Client[];
  now: number;
  sync: ForecastSyncItemView[];
  logs: Log[];
  canEmail: boolean;
  refresh: (week: string) => Promise<void>;
  move: (id: string, date: string) => Promise<void>;
  timer: (task: T) => Promise<void>;
  complete: (task: T) => Promise<void>;
  log: (task: T) => void;
}) {
  const days = Array.from({ length: 7 }, (_, i) => offsetDay(week, i));
  const [day, setDay] = useState(days.includes(today) ? today : week);
  const [mode, setMode] = useState<
    "task" | "tools" | "add" | "focus" | "review" | "hub" | null
  >(null);
  const [focus, setFocus] = useState("");
  const [query, setQuery] = useState("");
  const [draft, setDraft] = useState(blank(day));
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [month, setMonth] = useState(day.slice(0, 7));
  const [items, setItems] = useState<WorkItem[] | null>(null);
  const [tomorrow, setTomorrow] = useState<Brief[] | null>(null);
  const [book, setBook] = useState("");
  const [bookDate, setBookDate] = useState(day);
  const [estimate, setEstimate] = useState("1");
  const [revision, setRevision] = useState(0);
  const endpoint = "/api/forecast/" + person + "/planner";
  const next = offsetDay(day, 1);
  const rows = tasks
    .filter((t) => t.task_date === day)
    .sort(
      (a, b) =>
        a.completed - b.completed ||
        ranks[a.importance || "medium"] - ranks[b.importance || "medium"] ||
        (a.start_time || "99").localeCompare(b.start_time || "99"),
    );
  const open = rows.filter((t) => !t.completed);
  const active =
    mode === "focus"
      ? open.find((t) => t.id === focus)
      : open.find(isRunning) || open[0];
  const synced = sync.filter((i) => i.date === day);
  function planned(date: string) {
    return (
      tasks
        .filter((t) => t.task_date === date)
        .reduce((sum, t) => sum + t.hours, 0) +
      sync.filter((i) => i.date === date).reduce((sum, i) => sum + i.hours, 0)
    );
  }
  const total = planned(day);
  const done =
    rows.filter((t) => t.completed).reduce((s, t) => s + t.hours, 0) +
    synced
      .filter((i) => i.source === "actual")
      .reduce((s, i) => s + i.hours, 0);
  const clientHours = new Map<string, number>();
  for (const entry of [
    ...logs.filter((l) => l.date === day),
    ...synced
      .filter((i) => i.source === "actual")
      .map((i) => ({ client: i.clientName, hours: i.hours })),
  ]) {
    const name = entry.client || "Internal";
    clientHours.set(name, (clientHours.get(name) || 0) + entry.hours);
  }
  useEffect(() => {
    let ignore = false;
    if (mode === "hub" && canEmail) {
      request(endpoint + "?period=" + month)
        .then((r) => {
          if (!ignore) setItems(r.items);
        })
        .catch(() => {
          if (!ignore) setError("Could not load assigned accounts.");
        });
    }
    if (mode === "review") {
      request(endpoint + "?tomorrow=" + next)
        .then((r) => {
          if (!ignore) setTomorrow(r.tasks);
        })
        .catch(() => {
          if (!ignore) setError("Could not load tomorrow.");
        });
    }
    return () => {
      ignore = true;
    };
  }, [mode, endpoint, month, canEmail, next, revision]);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [progress, setProgress] = useState("");
  const eligible = open.filter(
    (t) => !isForecastMeeting(t) && !isRunning(t) && t.basecamp_project_id,
  );
  const selected = eligible.filter((t) => picked[t.id] !== undefined);
  const extra = (t: T) => Number(picked[t.id]);
  const sum = selected.reduce((n, t) => n + extra(t), 0);
  function suggested(t: T) {
    const tracked = trackedHours(t, now);
    return String(
      tracked > 0
        ? Math.max(0, Math.round((tracked - t.actual_hours) * 100) / 100)
        : t.actual_hours > 0
          ? 0
          : t.hours,
    );
  }
  function submitSelected() {
    if (!selected.length || busy) return;
    void run(async () => {
      const failures: string[] = [];
      for (const [index, t] of selected.entries()) {
        setProgress("Sending " + (index + 1) + " of " + selected.length + "…");
        try {
          const res = await fetch(
            "/api/forecast/" + person + "/" + encodeURIComponent(t.id),
            {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                finishSelected: {
                  hours: extra(t),
                  logged: t.actual_hours,
                  date: day,
                  project: t.basecamp_project_id,
                  todo: t.basecamp_todo_id,
                  step: t.basecamp_step_id,
                },
              }),
            },
          );
          const data = await res.json();
          if (!res.ok || !data.closed)
            failures.push(
              t.notes +
                ": " +
                (data.error || "Check Basecamp before retrying."),
            );
        } catch {
          failures.push(
            t.notes + ": Could not confirm. Check Basecamp before retrying.",
          );
        }
      }
      setProgress("");
      setPicked({});
      await refresh(week);
      const summary =
        selected.length -
        failures.length +
        " of " +
        selected.length +
        " closed in Basecamp.";
      if (failures.length) setError([summary, ...failures].join(" "));
      else setMessage(summary + " " + hours(sum) + " added.");
    });
  }
  function close() {
    if (progress) return;
    setPicked({});
    setMode(null);
    setError("");
    setMessage("");
  }
  function show(value: typeof mode) {
    setPicked({});
    setMessage("");
    setError("");
    setMode(value);
  }
  async function run(fn: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Please retry.");
    } finally {
      setBusy(false);
    }
  }
  function add(copy?: T) {
    const parsed = parseQuick(query, today, day, clients);
    setDraft({
      ...blank(day),
      ...(copy
        ? {
            client: copy.client,
            notes: copy.notes,
            hours: copy.hours,
            importance: copy.importance || "medium",
          }
        : parsed),
    });
    show("add");
  }
  async function create() {
    const client = clients.find(
      (c) => c.name.toLowerCase() === draft.client.trim().toLowerCase(),
    );
    const result = await request(endpoint, { ...draft, clientId: client?.id });
    setQuery("");
    close();
    const monday = parseWeekStart(draft.date)!;
    if (monday === week) setDay(draft.date);
    await refresh(monday);
    setMessage(
      result.ids.length === 1
        ? "Task added."
        : result.ids.length + " tasks scheduled.",
    );
  }
  function meta(t: T, fields: PlanFields) {
    void run(async () => {
      await request(endpoint, {
        id: t.id,
        importance: t.importance,
        deadline: t.deadline,
        ...fields,
      });
      await refresh(week);
    });
  }
  function carry(task: T) {
    void run(async () => {
      await move(task.id, next);
      setRevision((r) => r + 1);
      setMessage("Moved to " + dateLabel(next) + ".");
    });
  }
  function startFocus(task: T) {
    setFocus(task.id);
    show("focus");
  }
  const notice = error ? (
    <p role="alert" className="fp-danger">
      {error}
    </p>
  ) : message ? (
    <p role="status">{message}</p>
  ) : null;

  const [chosen, setChosen] = useState("");
  const t = rows.find((x) => x.id === chosen) || active || rows[0];

  useImperativeHandle(actions, () => (task: T) => {
    setDay(task.task_date);
    setChosen(task.id);
    show("task");
  });
  const baseDay = days.includes(today) ? today : week;
  const baseRows = tasks.filter(
    (x) => x.task_date === baseDay && !x.completed && !isForecastMeeting(x),
  );
  const first =
    baseRows.find(isRunning) ||
    baseRows.sort(
      (a, b) =>
        ranks[a.importance || "medium"] - ranks[b.importance || "medium"],
    )[0];
  const [automatic,enable]=useState(false);
  const [carryReport,report]=useState("");
  const preference="forecast-carry:"+person;
  const checked=useRef("");
  const reload=useRef(refresh);
  useEffect(()=>{reload.current=refresh},[refresh]);
  useEffect(()=>{try{enable(localStorage.getItem(preference)==="on")}catch{}},[preference]);
  const currentWeek=days.includes(today);
  useEffect(()=>{
    if(!automatic||!own||!currentWeek||checked.current===today)return;
    checked.current=today;
    void fetch("/api/forecast/"+encodeURIComponent(person),{
      method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({carryToday:today})
    }).then(async res=>{
      if(!res.ok) throw Error();
      const {moved}=await res.json();
      if(moved){report("Moved "+moved+" unfinished tasks to today.");await reload.current(week)}
    }).catch(()=>{checked.current="";report("Carryover failed. Refresh to retry.")});
  },[automatic,own,currentWeek,person,today,week]);
  const dailyLimit=[0,6].includes(new Date(baseDay+"T12:00:00Z").getUTCDay())?0:capacity;
  const completedWork=tasks.filter(t=>t.task_date===baseDay&&t.completed&&!isForecastMeeting(t));
  const unlogged=completedWork.filter(t=>!t.actual_hours&&!t.basecamp_time_entry_id);
  const budget = planned(baseDay);
  const finished =
    tasks
      .filter((x) => x.task_date === baseDay && x.completed)
      .reduce((n, x) => n + x.hours, 0) +
    sync
      .filter((x) => x.date === baseDay && x.source === "actual")
      .reduce((n, x) => n + x.hours, 0);
  return (
    <>
      <details style={{margin:"8px 0"}}>
        <summary style={{cursor:"pointer"}}>{dateLabel(baseDay)} · {hours(Math.abs(dailyLimit-budget))} {budget>dailyLimit?"over":"free"} · {hours(completedWork.reduce((n,t)=>n+t.hours,0))} estimated / {hours(completedWork.reduce((n,t)=>n+t.actual_hours,0))} logged on finished tasks
        {unlogged.length>0 && <strong className="fp-danger"> · {unlogged.length} missing time</strong>}</summary>
        {unlogged.map(t=><p key={t.id}>{t.notes} · <button onClick={()=>log(t)}>Log time</button></p>)}
        {own && <label><input type="checkbox" checked={automatic} onChange={e=>{
          const on=e.target.checked;
          try{localStorage.setItem(preference,on?"on":"off");enable(on);report("")}catch{report("Could not save this preference.")}
        }}/> When I open this week, move untouched work from the last workday to today. Meetings and tasks with time stay put.</label>}
      </details>
      {carryReport && <p role="status">{carryReport}</p>}
      <div className="fp-strip">
        {isToday && days.includes(today) && (
          <button
            className="fp-summary"
            onClick={() => {
              setDay(today);
              setChosen("");
              show("tools");
            }}
            title="View weekly workload"
          >
            <span>
              <strong>{hours(budget)}</strong> planned
            </span>
            <span>
              <strong>{hours(budget - finished)}</strong> left
            </span>
            {days.indexOf(today) < 5 && (
              <span className={budget > capacity ? "fp-danger" : "fp-free"}>
                {hours(Math.abs(capacity - budget))}{" "}
                {budget > capacity ? "over" : "free"}
              </span>
            )}
          </button>
        )}
        <div className="fp-shortcuts">
          <button
            className="fp-primary"
            onClick={() => {
              setDay(baseDay);
              setDraft(blank(baseDay));
              setQuery("");
              show("add");
            }}
          >
            ＋ Quick add
          </button>
          {isToday && first && (
            <button
              title={"Focus on " + first.notes}
              onClick={() => {
                setDay(baseDay);
                startFocus(first);
              }}
            >
              Focus
            </button>
          )}
          {canEmail && (
            <button
              onClick={() => {
                setDay(baseDay);
                setMonth(baseDay.slice(0, 7));
                setItems(null);
                setBook("");
                show("hub");
              }}
            >
              My email accounts
            </button>
          )}
          <button
            onClick={() => {
              setDay(baseDay);
              setChosen("");
              show("tools");
            }}
          >
            Week plan
          </button>
          {days.includes(today) && (
            <button
              onClick={() => {
                setDay(today);
                show("review");
              }}
            >
              Finish my day
            </button>
          )}
        </div>
      </div>
      {!mode && notice}
      {(mode === "task" || mode === "tools") && (
        <Sheet
          title={mode === "task" ? "Task options" : "Week plan"}
          close={close}
        >
          {" "}
          {mode === "tools" && (
            <>
              <div className="fp-days" aria-label="Daily workload">
                {days.map((date) => {
                  const value = planned(date);
                  const weekend = days.indexOf(date) > 4;
                  const free = weekend ? 0 : capacity - value;
                  return (
                    <button
                      key={date}
                      aria-pressed={day === date}
                      onClick={() => {
                        setDay(date);
                        setMessage("");
                        setError("");
                      }}
                    >
                      <span>{dateLabel(date)}</span>
                      <strong>{hours(value)}</strong>
                      <progress
                        value={Math.min(capacity, value)}
                        max={capacity}
                        className={free < 0 ? "fp-over" : ""}
                      />
                      <small className={free < 0 ? "fp-danger" : ""}>
                        {weekend
                          ? "Weekend"
                          : free < 0
                            ? hours(-free) + " over"
                            : free
                              ? hours(free) + " free"
                              : "Full"}
                      </small>
                    </button>
                  );
                })}
              </div>

              <p>
                {hours(total)} planned · {hours(done)} completed ·{" "}
                {hours(total - done)} remaining
              </p>
              <form
                className="fp-quick"
                onSubmit={(e) => {
                  e.preventDefault();
                  add();
                }}
              >
                <input
                  aria-label="Quick task"
                  placeholder="Review client email tomorrow 1.5h"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
                <button className="fp-main-btn">+ Quick add</button>
              </form>
            </>
          )}{" "}
          {t && (
            <div className="fp-form" key={t.id}>
              <label>
                Task for {dateLabel(day)}
                <select
                  value={t.id}
                  onChange={(e) => setChosen(e.target.value)}
                >
                  {rows.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.client} · {x.notes}
                    </option>
                  ))}
                </select>
              </label>
              <div>
                <label>
                  Priority
                  <select
                    aria-label="Priority"
                    className={"fp-" + t.importance}
                    value={t.importance || "medium"}
                    onChange={(e) =>
                      meta(t, { importance: e.target.value as Priority })
                    }
                  >
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </select>
                </label>{" "}
                <label
                  className={
                    !t.completed && t.deadline && t.deadline < today
                      ? "fp-danger"
                      : ""
                  }
                >
                  Due{" "}
                  <input
                    type="date"
                    aria-label="Deadline"
                    key={t.deadline}
                    defaultValue={t.deadline}
                    onBlur={(e) => {
                      if (e.target.value !== (t.deadline || ""))
                        meta(t, { deadline: e.target.value });
                    }}
                  />
                </label>
              </div>
              <div>
                {!t.completed && !isForecastMeeting(t) && (
                  <button onClick={() => startFocus(t)}>Focus</button>
                )}
                <button onClick={() => add(t)}>Duplicate</button>
                {!t.completed && !isForecastMeeting(t) && (
                  <button disabled={busy} onClick={() => carry(t)}>
                    Move to {dateLabel(next)}
                  </button>
                )}
              </div>
            </div>
          )}
          {notice}
          {mode === "tools" && (
            <div className="fp-footer">
              <button onClick={() => show("review")}>Finish my day</button>
              {canEmail && (
                <button
                  onClick={() => {
                    setMonth(day.slice(0, 7));
                    setBook("");
                    setItems(null);
                    show("hub");
                  }}
                >
                  My email accounts
                </button>
              )}
            </div>
          )}
        </Sheet>
      )}
      <datalist id="fp-clients">
        {clients.map((c) => (
          <option key={c.id} value={c.name} />
        ))}
      </datalist>
      {mode === "add" && (
        <Sheet title="Plan a task" close={close}>
          <form
            className="fp-quick"
            onSubmit={(e) => {
              e.preventDefault();
              add();
            }}
          >
            <input
              aria-label="Quick entry"
              placeholder="Design Swing Inn email tomorrow 1.5h"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button disabled={!query.trim()}>Fill details</button>
          </form>
          <form
            className="fp-form"
            onSubmit={(e) => {
              e.preventDefault();
              void run(create);
            }}
          >
            <label>
              Task
              <input
                required
                autoFocus
                value={draft.notes}
                onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
              />
            </label>
            <label>
              Client
              <input
                list="fp-clients"
                placeholder="Internal or client name"
                value={draft.client}
                onChange={(e) => setDraft({ ...draft, client: e.target.value })}
              />
            </label>
            <div>
              <label>
                Scheduled
                <input
                  type="date"
                  required
                  value={draft.date}
                  onChange={(e) => setDraft({ ...draft, date: e.target.value })}
                />
              </label>
              <label>
                Hours
                <input
                  type="number"
                  required
                  min=".01"
                  max="24"
                  step="any"
                  value={draft.hours || ""}
                  onChange={(e) =>
                    setDraft({ ...draft, hours: Number(e.target.value) })
                  }
                />
              </label>
            </div>
            <div>
              <label>
                Priority
                <select
                  value={draft.importance}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      importance: e.target.value as Priority,
                    })
                  }
                >
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </select>
              </label>
              <label>
                Deadline
                <input
                  type="date"
                  value={draft.deadline}
                  onChange={(e) =>
                    setDraft({ ...draft, deadline: e.target.value })
                  }
                />
              </label>
            </div>
            <div>
              <label>
                Repeat
                <select
                  value={draft.cadence}
                  onChange={(e) =>
                    setDraft({ ...draft, cadence: e.target.value as Repeat })
                  }
                >
                  <option value="once">Once</option>
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                </select>
              </label>
              {draft.cadence !== "once" && (
                <label>
                  Total occurrences
                  <input
                    required
                    type="number"
                    min="2"
                    max="52"
                    value={draft.count || ""}
                    onChange={(e) =>
                      setDraft({ ...draft, count: Number(e.target.value) })
                    }
                  />
                </label>
              )}
            </div>
            {notice}
            <button disabled={busy} className="fp-main-btn">
              {draft.cadence === "once"
                ? "Add task"
                : "Schedule " + draft.count + " tasks"}
            </button>
          </form>
        </Sheet>
      )}
      {mode === "focus" && active && (
        <Sheet title="Focus" close={close}>
          <div className="fp-focus">
            <small>{active.client}</small>
            <h2>{active.notes}</h2>
            <b>{formatTracked(trackedSeconds(active, now), true)}</b>
            <p>
              {hours(active.hours)} estimated · {hours(active.actual_hours)}{" "}
              logged
            </p>
            <button
              disabled={busy}
              onClick={() => void run(() => timer(active))}
            >
              {isRunning(active) ? "Pause" : "Start timer"}
            </button>
            <button
              className="fp-main-btn"
              disabled={busy}
              onClick={() => {
                close();
                void run(() => complete(active));
              }}
            >
              Complete
            </button>
            {active.todoUrl && (
              <p>
                <a target="_blank" rel="noreferrer" href={active.todoUrl}>
                  Open in Basecamp ↗
                </a>
              </p>
            )}
            <p>
              Up next ·{" "}
              {open.find((t) => t.id !== active.id)?.notes ||
                "Nothing scheduled"}
            </p>
            {notice}
          </div>
        </Sheet>
      )}
      {mode === "review" && (
        <Sheet title={"Review · " + dateLabel(day)} close={close}>
          <h3>Completed · {rows.length - open.length}</h3>
          {!rows.some((t) => t.completed) && <p>No tasks completed yet.</p>}
          {rows
            .filter((t) => t.completed)
            .map((t) => (
              <div className="fp-item" key={t.id}>
                <span>
                  {t.notes}
                  <small>
                    {t.client} · {hours(t.actual_hours)} logged
                  </small>
                </span>
                {shouldAskToLogOnComplete(t, now) && (
                  <button
                    onClick={() => {
                      if (busy) return;
                      close();
                      log(t);
                    }}
                  >
                    Review time
                  </button>
                )}
              </div>
            ))}
          <form
            className="fp-batch"
            onKeyDown={(e) => {
              if (e.key === "Enter" && e.target instanceof HTMLInputElement) e.preventDefault();
            }}
            onSubmit={(e) => {
              e.preventDefault();
              submitSelected();
            }}
          >
            <div className="fp-batch-head">
              <h3>Unfinished · {open.length}</h3>
              {eligible.length > 0 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    setPicked(
                      selected.length === eligible.length
                        ? {}
                        : Object.fromEntries(
                            eligible.map((t) => [
                              t.id,
                              picked[t.id] ?? suggested(t),
                            ]),
                          ),
                    )
                  }
                >
                  {selected.length === eligible.length
                    ? "Clear selection"
                    : "Select all (" + eligible.length + ")"}
                </button>
              )}
            </div>
            {!open.length && <p>All clear for this day.</p>}
            {eligible.length > 0 && (
              <p>
                Check the hours before sending. Suggestions use timer time or
                planned hours. Already logged time is excluded.
              </p>
            )}
            {open.map((t) => {
              const checked = picked[t.id] !== undefined;
              const reason = isForecastMeeting(t)
                ? "Meeting"
                : isRunning(t)
                  ? "Pause timer first"
                  : !t.basecamp_project_id
                    ? "Link a project first"
                    : "";
              return (
                <div className="fp-batch-row" key={t.id}>
                  <label>
                    <input
                      type="checkbox"
                      disabled={busy || !!reason}
                      checked={checked}
                      onChange={(e) => {
                        const copy = { ...picked };
                        if (e.target.checked) copy[t.id] = suggested(t);
                        else delete copy[t.id];
                        setPicked(copy);
                      }}
                    />
                    <span>
                      {t.notes}
                      <small>
                        {t.client} · {hours(t.actual_hours)} logged
                        {reason
                          ? " · " + reason
                          : t.basecamp_step_id
                            ? " · Subtask"
                            : !t.basecamp_todo_id
                              ? t.basecamp_todolist_id
                                ? " · Creates to-do in chosen list"
                                : " · Creates to-do in Tasks"
                              : ""}
                      </small>
                    </span>
                  </label>
                  {checked ? (
                    <label className="fp-extra">
                      Add{" "}
                      <input
                        type="number"
                        required
                        min={
                          t.actual_hours > 0 && t.basecamp_todo_id ? 0 : 0.01
                        }
                        max={24}
                        step="0.01"
                        aria-label={"Additional hours for " + t.notes}
                        disabled={busy}
                        value={picked[t.id]}
                        onChange={(e) =>
                          setPicked({ ...picked, [t.id]: e.target.value })
                        }
                      />{" "}
                      h
                    </label>
                  ) : (
                    !isForecastMeeting(t) && (
                      <button
                        type="button"
                        disabled={busy || isRunning(t)}
                        onClick={() => carry(t)}
                      >
                        {day === today
                          ? "Tomorrow"
                          : "Move to " + dateLabel(next)}
                      </button>
                    )
                  )}
                </div>
              );
            })}
            {selected.length > 0 && (
              <div className="fp-send">
                <strong>
                  {selected.length} selected · {hours(sum)} to add
                </strong>
                <button type="submit" className="fp-main-btn" disabled={busy}>
                  {progress ||
                    (sum
                      ? "Log time & close selected"
                      : "Close selected without adding time")}
                </button>
              </div>
            )}
            {notice}
          </form>
          <h3>Time by client</h3>
          {clientHours.size ? (
            [...clientHours].map(([name, v]) => (
              <div className="fp-item" key={name}>
                {name}
                <b>{hours(v)}</b>
              </div>
            ))
          ) : (
            <p>No hours logged.</p>
          )}
          <h3>{dateLabel(next)} · Upcoming</h3>
          {tomorrow && (
            <p>
              {hours(tomorrow.reduce((sum, t) => sum + t.hours, 0))} planned
            </p>
          )}
          {tomorrow === null ? (
            <p>Loading…</p>
          ) : tomorrow.length ? (
            tomorrow.map((t) => (
              <div className="fp-item" key={t.id}>
                {t.client} · {t.notes}
                <b>{hours(t.hours)}</b>
              </div>
            ))
          ) : (
            <p>No open tasks.</p>
          )}
          <button disabled={busy} onClick={close} className="fp-main-btn">
            Done reviewing
          </button>
        </Sheet>
      )}
      {mode === "hub" && canEmail && (
        <Sheet title="My email accounts" close={close}>
          <div className="fp-item">
            <button
              aria-label="Previous month"
              onClick={() => {
                setItems(null);
                setMonth(shiftPeriod(month, -1));
                setBook("");
              }}
            >
              ‹
            </button>
            <b>{periodLabel(month)}</b>
            <button
              aria-label="Next month"
              onClick={() => {
                setItems(null);
                setMonth(shiftPeriod(month, 1));
                setBook("");
              }}
            >
              ›
            </button>
          </div>
          <p>
            Scheduling reserves time. Delivery and flow verification stay in the
            Hub.
          </p>
          {notice}
          {items === null ? (
            !error && <p>Loading…</p>
          ) : !items.length ? (
            <p>No outstanding work for your assigned accounts.</p>
          ) : (
            items.map((item) => (
              <div key={item.key}>
                <div className="fp-item">
                  <span>
                    <b>{item.client}</b>
                    <small>
                      {item.title} · {item.remaining} outstanding
                      {item.booked ? " · " + item.booked + " scheduled" : ""}
                      {item.due ? " · Due " + item.due : ""}
                    </small>
                  </span>
                  <button
                    disabled={busy || item.booked >= item.remaining}
                    onClick={() => {
                      setBook(item.key);
                      setEstimate("1");
                      setBookDate(day);
                    }}
                  >
                    {item.booked >= item.remaining ? "Scheduled" : "Schedule"}
                  </button>
                </div>
                {book === item.key && (
                  <form
                    className="fp-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void run(async () => {
                        await request(endpoint, {
                          hubKey: item.key,
                          date: bookDate,
                          hours: Number(estimate),
                          period: month,
                        });
                        setBook("");
                        setRevision((r) => r + 1);
                        setMessage("Scheduled for " + dateLabel(bookDate));
                        await refresh(week);
                      });
                    }}
                  >
                    <div>
                      <label>
                        Day
                        <input
                          type="date"
                          required
                          value={bookDate}
                          onChange={(e) => setBookDate(e.target.value)}
                        />
                      </label>
                      <label>
                        Hours
                        <input
                          type="number"
                          required
                          min=".01"
                          max="24"
                          step="any"
                          value={estimate}
                          onChange={(e) => setEstimate(e.target.value)}
                        />
                      </label>
                    </div>
                    <button className="fp-main-btn" disabled={busy}>
                      Add to Forecast
                    </button>
                  </form>
                )}
              </div>
            ))
          )}
        </Sheet>
      )}
    </>
  );
}
