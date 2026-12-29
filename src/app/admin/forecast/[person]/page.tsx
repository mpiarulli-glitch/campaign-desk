"use client";

import {Planner} from "@/components/forecast/Planner";
import type {PlanFields} from "@/lib/forecast-planner";
import Link from "next/link";
import { Crumbs } from "@/components/Crumbs";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { ForecastCalendar } from "@/components/ForecastCalendar";
import { SilentBasecampClientMatch } from "@/components/MissingBasecampProjects";
import { ForecastQueue, type AssignedSource } from "@/components/ForecastQueue";
import {
  ForecastSubtaskButton,
  ForecastSubtasks,
} from "@/components/ForecastSubtasks";
import { ForecastTasksPanel } from "@/components/ForecastTasksPanel";
import { SyncedForecastRows } from "@/components/SyncedForecastItems";
import {
  dayBarHours,
  type ForecastSyncDayHours,
  type ForecastSyncItemView,
} from "@/lib/forecast-sync-view";
import { rankForecastPickerOptions } from "@/lib/forecast-picker-search";
import {
  TASK_COLORS,
  normalizeTaskColor,
  type TaskColor,
} from "@/lib/forecast-colors";
import { minHoursForTodos, splitHours } from "@/lib/forecast-hours";
import {
  bookedRecordingIds,
  queueTodoLinkage,
  queueTodoNotes,
  sortQueueTodos,
  type ForecastDrag,
  type QueueTodo,
} from "@/lib/forecast-queue";
import {
  formatForecastedHours,
  formatTimeLabel,
  padTime,
  parseTimeInput,
  staggerStartTimes,
  sumForecastedHours,
} from "@/lib/forecast-time";
import {
  FORECAST_TIMER_CHANGED,
  formatTracked,
  hasTimesheetDestination,
  hoursToOffer,
  isForecastMeeting,
  isRunning,
  meetingNeedsCalendar,
  notifyForecastTimerChanged,
  resolveLogTimeDate,
  shouldAskToLogOnComplete,
  trackedSeconds,
} from "@/lib/forecast-timer";
import { DAILY_CAPACITY_HOURS } from "@/lib/forecast-capacity";
import { addWeeks, currentWeek, isCurrentWeek, weekLabel } from "@/lib/week";

type Task = PlanFields & {
  id: string;
  person: string;
  task_date: string;
  client: string;
  notes: string;
  hours: number;
  completed: number;
  color: string;
  start_time: string;
  basecamp_todo_id: string;
  basecamp_step_id: string;
  basecamp_project_id: string;
  basecamp_event_id: string;
  kind?: "work" | "meeting";
  from_google?:number;
  actual_hours: number;
  basecamp_time_entry_id: string;
  tracked_seconds: number;
  timer_started_at: string;
  sort_order: number;
  subtasks?: Array<{ id: string; notes: string; completed: number }>;
};

type Data = {
  person: string;
  ownForecast?:boolean;
  canPlanEmail: boolean;
  clientLogs: Array<{date:string;client:string;hours:number}>;
  label: string;
  week: string;
  tasks: Task[];
  hours: number;
  capacity: number;
  allocationPct: number;
  note: string;
  canUndoPlan?: boolean;
  // Hours logged to Basecamp, keyed by the day they were written (not the
  // task's current slot). Week/day gauges read this so a move cannot steal them.
  loggedByDate?: Record<string, number>;
  // SEO Ops items for this week. Read-only, and not part of loggedByDate.
  syncItems?: ForecastSyncItemView[];
  // Mon–Fri slice of those items. The week gauge already counts the total.
  syncByDate?: Record<string, ForecastSyncDayHours>;
  // SEO Ops actuals for this week. Added once to the week total.
  syncTrackedHours?: number;
  // Estimate hours for a later week, or the same actuals once the week has started.
  syncForecastHours?: number;
  // Meeting portion of those hours. The client name is Internal.
  syncInternalHours?: number;
  bookings?: Array<{
    id: string;
    completed: boolean;
    taskDate: string;
    recordingId: string;
  }>;
  google?: {
    configured: boolean;
    canConnect:boolean;
    lastSuccess:string|null;
    error:string|null;
    connected: boolean;
  } | null;
};

type ClientOption = { id: string; name: string; internal?: boolean; unlinked?: boolean };

function pickerProjectId(clientId: string): string {
  if (clientId.startsWith("internal:")) return clientId.slice("internal:".length);
  if (clientId.startsWith("project:")) return clientId.slice("project:".length);
  return "";
}

type BcTodo = {
  id: string;
  title: string;
  list: string;
  dueOn: string | null;
  assigned?: boolean;
  kind?: "todo" | "step";
  parentId?: string;
  parentTitle?: string;
};

// Per-client cache of the Basecamp todo picker's contents. `reason` explains an
// empty list so the form can tell someone why they're typing instead of picking.
type TodoState = {
  loading: boolean;
  todos: BcTodo[];
  assignedCount: number;
  projectId: string;
  reason: string | null;
};

// A Basecamp schedule entry, i.e. a meeting. Booked into the forecast so a
// meeting takes up its real hours without anyone creating a todo to represent
// it. Picked meetings often belong to no client (internal MEG calls). Typed
// ones ask for a client or project so they can be written onto that calendar.
type BcEvent = {
  id: string;
  title: string;
  clientId: string | null;
  clientName: string;
  projectName: string;
  projectId?: string;
  allDay: boolean;
  time: string;
  startTime: string;
  hours: number;
  participants: string;
};

// Per-date cache of the meeting picker, keyed by the day being added to.
type EventState = {
  loading: boolean;
  mine: BcEvent[];
  others: BcEvent[];
  reason: string | null;
};

// Same Mon-Fri math as lib/week.ts's weekdays(), duplicated client-side so
// this page doesn't need a server round trip just to lay out the columns.
function weekdays(weekStart: string): string[] {
  const [y, m, d] = weekStart.split("-").map(Number);
  const out: string[] = [];
  for (let i = 0; i < 5; i++) {
    const dt = new Date(y, m - 1, d + i);
    out.push(
      `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`
    );
  }
  return out;
}

function dayName(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { weekday: "long" });
}
function dayShortDate(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}
function todayYmd(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function addDaysYmd(ymd: string, n: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(y, m - 1, d + n);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
}

// Keep bulk-add order as the picker lists them, not the order they were ticked,
// so four assigned todos still land in the same order as Basecamp.
function todosInOrder(todos: BcTodo[], ids: string[]): BcTodo[] {
  const want = new Set(ids);
  return todos.filter((t) => want.has(t.id));
}

// "work" is the original flow: pick a client, then one of its Basecamp todos.
// "meeting" books a slot locally. Completing a typed meeting asks which client
// it was for and writes it onto that project's Basecamp calendar.
type DraftMode = "work" | "meeting";

type Draft = {
  mode: DraftMode;
  // Selected rev_client. `client` carries the name, which is what gets stored.
  clientId: string;
  client: string;
  notes: string;
  hours: string;
  startTime: string;
  // Basecamp todos picked for this add. One row is created per id, so completing
  // or logging time still attaches to that specific todo. Empty when typing by
  // hand or booking a meeting.
  todoIds: string[];
  projectId: string;
  // Set instead when the row came from the meeting picker. Never set alongside
  // todoIds: a meeting has nothing to close.
  eventId: string;
  // True once someone chooses to type the task or meeting rather than pick one.
  manual: boolean;
  listId?: string;
};

const emptyDraft: Draft = {
  mode: "work",
  clientId: "",
  client: "",
  notes: "",
  hours: "",
  startTime: "",
  todoIds: [],
  projectId: "",
  eventId: "",
  manual: false,
};

/**
 * Type-to-filter client picker.
 *
 * Replaces a plain <select>, which meant scrolling ~60 accounts to find one.
 * Filtering is case-insensitive. A leading match ranks above a word that
 * starts with the query ("leader" finds Leadership), which ranks above a
 * match anywhere in the name, so typing "kr" puts Krak Boba above
 * "Looda House Pawn (Krak)". Punctuation is ignored, so "todo" finds
 * "To-Do's". Internal MEG projects sit in the same list, tagged so they
 * don't read as billing clients.
 */
function ClientCombobox({
  clients,
  value,
  onPick,
  autoFocus,
  style,
  placeholder,
}: {
  clients: ClientOption[];
  value: string;
  onPick: (clientId: string) => void;
  autoFocus?: boolean;
  style?: React.CSSProperties;
  placeholder?: string;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();

  const selected = clients.find((c) => c.id === value);

  const matches = useMemo(
    () => rankForecastPickerOptions(clients, query),
    [clients, query]
  );

  // The list shrinks as you type, so the highlight has to come back in range or
  // Enter would pick nothing.
  useEffect(() => {
    setActive((a) => (a >= matches.length ? 0 : a));
  }, [matches.length]);

  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery("");
      }
    }
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  function choose(c: ClientOption) {
    onPick(c.id);
    setQuery("");
    setOpen(false);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) setOpen(true);
      else setActive((a) => Math.min(matches.length - 1, a + 1));
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
      return;
    }
    if (e.key === "Enter") {
      if (!open) return;
      e.preventDefault();
      const hit = matches[active];
      if (hit) choose(hit);
      return;
    }
    if (e.key === "Escape") {
      if (!open) return;
      // Stop the week view's add form from closing on the same keystroke.
      e.stopPropagation();
      setOpen(false);
      setQuery("");
    }
  }

  return (
    <div className="fc-combo" ref={wrapRef} style={style}>
      <input
        ref={inputRef}
        // While open the box is a search field; closed, it displays the choice.
        value={open ? query : selected?.name || ""}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        placeholder={selected ? selected.name : placeholder || "Type a client or project"}
        autoFocus={autoFocus}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-label="Client or project"
        autoComplete="off"
      />
      {open ? (
        <ul className="fc-combo-list" id={listId} role="listbox">
          {matches.length === 0 ? (
            <li className="fc-combo-empty">No matches</li>
          ) : (
            matches.map((c, i) => (
              <li key={c.id}>
                <button
                  type="button"
                  role="option"
                  aria-selected={c.id === value}
                  className={`fc-combo-item ${i === active ? "is-active" : ""} ${
                    c.id === value ? "is-picked" : ""
                  }`}
                  // mousedown fires before the outside-click handler closes the list.
                  onMouseDown={(e) => {
                    e.preventDefault();
                    choose(c);
                  }}
                  onMouseEnter={() => setActive(i)}
                >
                  <span className="fc-combo-name">{c.name}</span>
                  {c.unlinked ? <span className="fc-combo-tag">not linked</span> : null}
                  {c.internal ? <span className="fc-combo-tag">internal</span> : null}
                </button>
              </li>
            ))
          )}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * Type-to-filter Basecamp todo picker, multi-select.
 *
 * A native <select> could only take one todo and could not be searched. This
 * keeps the list open while ticking, so four todos on the same client become
 * four forecast rows in one add. Typing ranks a leading title match above a
 * match anywhere in the title, then a match in the list name.
 */
function TodoPicker({
  todos,
  selectedIds,
  onChange,
  autoFocus,
  style,
}: {
  todos: BcTodo[];
  selectedIds: string[];
  onChange: (ids: string[]) => void;
  autoFocus?: boolean;
  style?: React.CSSProperties;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const selected = useMemo(() => new Set(selectedIds), [selectedIds]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return todos;
    const starts: BcTodo[] = [];
    const contains: BcTodo[] = [];
    const inList: BcTodo[] = [];
    for (const t of todos) {
      const title = t.title.toLowerCase();
      const list = t.list.toLowerCase();
      const parent = (t.parentTitle || "").toLowerCase();
      if (title.startsWith(q)) starts.push(t);
      else if (title.includes(q)) contains.push(t);
      else if (list.includes(q) || parent.includes(q)) inList.push(t);
    }
    return [...starts, ...contains, ...inList];
  }, [todos, query]);

  // Empty query: assigned work first, then each Basecamp list. A search flattens
  // that so the ranking above is what you actually see.
  const groups = useMemo(() => {
    const q = query.trim();
    if (q) {
      return filtered.length ? [["Matching", filtered] as [string, BcTodo[]]] : [];
    }
    const assigned = todos.filter((t) => t.assigned);
    const map = new Map<string, BcTodo[]>();
    for (const t of todos) {
      const list = map.get(t.list) || [];
      list.push(t);
      map.set(t.list, list);
    }
    const byList: Array<[string, BcTodo[]]> = [...map.entries()];
    return assigned.length ? [["Assigned to you", assigned] as [string, BcTodo[]], ...byList] : byList;
  }, [todos, filtered, query]);

  const flat = useMemo(() => groups.flatMap(([, items]) => items), [groups]);

  useEffect(() => {
    setActive((a) => (a >= flat.length ? 0 : a));
  }, [flat.length]);

  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery("");
      }
    }
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  function toggle(id: string) {
    onChange(selected.has(id) ? selectedIds.filter((x) => x !== id) : [...selectedIds, id]);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) setOpen(true);
      else setActive((a) => Math.min(flat.length - 1, a + 1));
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
      return;
    }
    if (e.key === "Enter") {
      if (!open) {
        setOpen(true);
        return;
      }
      const hit = flat[active];
      if (!hit) return;
      e.preventDefault();
      toggle(hit.id);
      return;
    }
    if (e.key === "Escape") {
      if (!open) return;
      e.stopPropagation();
      setOpen(false);
      setQuery("");
    }
  }

  const closedLabel =
    selectedIds.length === 0
      ? ""
      : selectedIds.length === 1
        ? todos.find((t) => t.id === selectedIds[0])?.title || "1 todo selected"
        : `${selectedIds.length} todos selected`;

  return (
    <div className="fc-combo fc-combo-todos" ref={wrapRef} style={style}>
      <input
        value={open ? query : closedLabel}
        onChange={(e) => {
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        placeholder={closedLabel || "Type to find a todo"}
        autoFocus={autoFocus}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-label="Basecamp todos"
        autoComplete="off"
      />
      {open ? (
        <ul className="fc-combo-list" id={listId} role="listbox" aria-multiselectable="true">
          {groups.length === 0 ? (
            <li className="fc-combo-empty">No matches</li>
          ) : (
            groups.map(([label, items], gi) => {
              const offset = groups.slice(0, gi).reduce((n, [, g]) => n + g.length, 0);
              return (
              <li key={label} className="fc-combo-group">
                {query.trim() ? null : (
                  <div className="fc-combo-group-label">{label}</div>
                )}
                {items.map((t, itemIndex) => {
                  const i = offset + itemIndex;
                  const picked = selected.has(t.id);
                  return (
                    <button
                      key={`${label}:${t.id}`}
                      type="button"
                      role="option"
                      aria-selected={picked}
                      className={`fc-combo-item ${i === active ? "is-active" : ""} ${
                        picked ? "is-picked" : ""
                      } ${t.kind === "step" ? "is-step" : ""}`}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        toggle(t.id);
                      }}
                      onMouseEnter={() => setActive(i)}
                    >
                      <span className={`fc-combo-check ${picked ? "is-on" : ""}`} aria-hidden="true" />
                      <span className="fc-combo-todo">
                        {t.title}
                        {t.kind === "step" ? <span className="fc-combo-tag">subtask</span> : null}
                        {t.kind === "step" && t.parentTitle ? (
                          <span className="fc-combo-tag">{t.parentTitle}</span>
                        ) : null}
                        {t.dueOn ? <span className="fc-combo-tag">due {t.dueOn}</span> : null}
                        {query.trim() && t.list ? (
                          <span className="fc-combo-tag">{t.list}</span>
                        ) : null}
                      </span>
                    </button>
                  );
                })}
              </li>
              );
            })
          )}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * Colour swatches for a task.
 *
 * This replaced the priority picker. Priority was three fixed dots that doubled
 * as the block's colour, so colour-coding a week by client or by kind of work
 * meant lying about urgency. Colour is now just colour.
 */
function ColorPicker({
  value,
  onChange,
}: {
  value: string;
  onChange: (color: TaskColor) => void;
}) {
  const current = normalizeTaskColor(value);
  return (
    <div className="fc-swatches" role="group" aria-label="Task colour">
      {TASK_COLORS.map((c) => (
        <button
          key={c.id}
          type="button"
          className={`fc-swatch col-${c.id} ${current === c.id ? "is-on" : ""}`}
          title={c.label}
          aria-label={c.label}
          aria-pressed={current === c.id}
          onClick={() => onChange(c.id)}
        />
      ))}
    </div>
  );
}

function todoHint(draft: Draft, state: TodoState | undefined): string {
  if (!draft.clientId) return "";
  if (!state || state.loading) return "";
  if (draft.manual) return "";
  if (draft.todoIds.length > 1) {
    const hours = Number(draft.hours);
    if (Number.isFinite(hours) && hours > 0) {
      const slices = splitHours(hours, draft.todoIds.length);
      if (slices.every((h) => h > 0)) {
        const same = slices.every((h) => h === slices[0]);
        return same
          ? `${draft.todoIds.length} selected. ${slices[0]}h each.`
          : `${draft.todoIds.length} selected. Split ${slices.join(" / ")}h.`;
      }
    }
    return `${draft.todoIds.length} selected. Hours split across them.`;
  }
  if (!state.todos.length) {
    if (state.reason === "no-project") {
      return "This client has no Basecamp project set, so type the task instead.";
    }
    if (state.reason === "not-connected") {
      return "Basecamp isn't connected, so type the task instead.";
    }
    if (state.reason === "person-not-connected") {
      return "Connect your own Basecamp account to pick from your to-dos. Until then, type the task instead.";
    }
    return "No open Basecamp todos found here, so type the task instead.";
  }
  return `${state.todos.length} open todos${
    state.assignedCount ? `, ${state.assignedCount} assigned to you` : ""
  }.`;
}

// Same idea as todoHint, for the meeting picker.
function eventHint(draft: Draft, state: EventState | undefined): string {
  if (draft.manual) {
    return "We'll ask which client this was for when you finish, and add it to that Basecamp calendar.";
  }
  if (!state || state.loading) return "";
  const total = state.mine.length + state.others.length;
  if (!total) {
    if (state.reason === "never-synced") {
      return "Basecamp events haven't synced yet. Type the meeting name instead.";
    }
    return "No Basecamp events on this day. Type the meeting name instead. We'll ask which client when you finish.";
  }
  if (!state.mine.length) {
    return `${total} on the schedule, none listing you.`;
  }
  return `${state.mine.length} with you${
    state.others.length ? `, ${state.others.length} other` : ""
  }.`;
}

function TaskListPicker({ person, projectId, value, onChange }: {
  person: string;
  projectId: string;
  value: string;
  onChange: (id: string) => void;
}) {
  const [lists, setLists] = useState<Array<{ id: string; name: string }> | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ person, project: projectId });
    fetch(`/api/forecast/todolists?${params}`, { signal: controller.signal })
      .then(res => res.ok ? res.json() : null)
      .then(data => { if (!controller.signal.aborted) setLists(data?.lists || []); })
      .catch(() => { if (!controller.signal.aborted) setLists([]); });
    return () => controller.abort();
  }, [person, projectId]);

  return (
    <label style={{ display: "grid", gap: 4, marginTop: 6, fontSize: 12, maxWidth: 360 }}>
      Basecamp to-do list
      <select value={value} disabled={!lists} onChange={e => onChange(e.target.value)}
        style={{ width: "100%", minWidth: 0 }}>
        <option value="">{lists ? "Only create a to-do when logging time" : "Loading lists…"}</option>
        {value && !lists?.some(list => list.id === value) && <option value={value}>Selected list</option>}
        {lists?.map(list => <option key={list.id} value={list.id}>{list.name}</option>)}
      </select>
      <span className="muted">
        {lists && !lists.length ? "No lists available for this project."
          : value ? "Completing this task will close it in this list. Logging time first creates it there."
          : "Choose a list to file this task when you complete it."}
      </span>
    </label>
  );
}

function AddTaskForm({
  person,
  draft,
  patch,
  clients,
  todoState,
  eventState,
  onPickClient,
  onPickMode,
  onAdd,
  onCancel,
  layout,
  autoFocus,
  busy,
}: {
  person: string;
  draft: Draft;
  patch: (p: Partial<Draft>) => void;
  clients: ClientOption[];
  todoState: TodoState | undefined;
  eventState: EventState | undefined;
  onPickClient: (clientId: string) => void;
  onPickMode: (mode: DraftMode) => void;
  onAdd: () => void;
  onCancel?: () => void;
  layout: "row" | "stack";
  autoFocus?: boolean;
  busy?: boolean;
}) {
  const stack = layout === "stack";
  const todos = useMemo(() => todoState?.todos || [], [todoState]);
  const meeting = draft.mode === "meeting";
  const selectedCount = draft.todoIds.length;

  const usePicker = Boolean(draft.clientId) && !draft.manual && todos.length > 0;
  const project = todoState?.projectId || draft.projectId;
  const listPicker = !meeting && !usePicker && draft.clientId && project && !todoState?.loading ? (
    <TaskListPicker key={`${person}:${project}`} person={person} projectId={project}
      value={draft.listId || ""} onChange={listId => patch({ listId })} />
  ) : null;
  const hint = meeting ? eventHint(draft, eventState) : todoHint(draft, todoState);

  // Work or meeting. Kept as two small buttons rather than a select because it
  // switches which fields are shown, and a select there reads like data entry.
  const modeToggle = (
    <div className="fc-mode" role="group" aria-label="What are you adding?">
      <button
        type="button"
        className={`fc-mode-btn ${draft.mode === "work" ? "is-on" : ""}`}
        onClick={() => onPickMode("work")}
      >
        Work
      </button>
      <button
        type="button"
        className={`fc-mode-btn ${meeting ? "is-on" : ""}`}
        onClick={() => onPickMode("meeting")}
      >
        Meeting
      </button>
    </div>
  );

  const meetingEvents = useMemo(() => {
    const mine = eventState?.mine || [];
    const others = eventState?.others || [];
    const out: Array<[string, BcEvent[]]> = [];
    if (mine.length) out.push(["On your schedule", mine]);
    if (others.length) out.push(["Other meetings that day", others]);
    return out;
  }, [eventState]);

  const hasEvents = Boolean(
    (eventState?.mine.length || 0) + (eventState?.others.length || 0)
  );
  // Picker only when there is something to pick and they haven't asked to type.
  // Typing during the load (or with no events) stays typed so a late fetch
  // cannot swap the box out from under them.
  const typeMeeting = meeting && (draft.manual || !hasEvents);

  // Picking a meeting fills in everything the row needs: the title becomes the
  // task text, the duration becomes the hours, and the event's client (if it has
  // one) is carried across so the row still lands under that client.
  const meetingField = typeMeeting ? (
    <input
      autoFocus={autoFocus}
      value={draft.notes}
      onChange={(e) =>
        patch({ notes: e.target.value, eventId: "", manual: true })
      }
      placeholder={
        eventState?.loading && !draft.manual && !draft.notes
          ? "Loading meetings..."
          : "Meeting name"
      }
      style={stack ? undefined : { flex: "3 1 260px" }}
    />
  ) : (
    <select
      autoFocus={autoFocus}
      value={draft.eventId}
      onChange={(e) => {
        const all = [...(eventState?.mine || []), ...(eventState?.others || [])];
        const hit = all.find((v) => v.id === e.target.value);
        patch({
          eventId: hit?.id || "",
          notes: hit?.title || "",
          hours: hit && hit.hours > 0 ? String(hit.hours) : "",
          startTime: hit && !hit.allDay ? hit.startTime || "" : "",
          clientId: hit?.clientId || "",
          client: hit?.clientName || "",
          todoIds: [],
          projectId: hit?.projectId || "",
          manual: false,
        });
      }}
      aria-label="Basecamp meeting"
      style={stack ? undefined : { flex: "3 1 260px" }}
    >
      <option value="">Pick a meeting</option>
      {meetingEvents.map(([label, items]) => (
        <optgroup key={label} label={label}>
          {items.map((v) => (
            <option key={`${label}:${v.id}`} value={v.id}>
              {v.time ? `${v.time} · ` : ""}
              {v.title}
              {v.clientName ? ` (${v.clientName})` : ""}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );

  const clientSelect = (
    <ClientCombobox
      clients={clients}
      value={draft.clientId}
      onPick={onPickClient}
      autoFocus={autoFocus && !meeting}
      placeholder={meeting ? "Pick a client or project" : undefined}
      style={stack ? undefined : { flex: "1 1 170px" }}
    />
  );

  const taskField = usePicker ? (
    <TodoPicker
      todos={todos}
      selectedIds={draft.todoIds}
      onChange={(todoIds) => patch({ todoIds })}
      style={stack ? undefined : { flex: "2 1 260px" }}
    />
  ) : (
    <input
      value={draft.notes}
      onChange={(e) => patch({ notes: e.target.value, todoIds: [] })}
      placeholder={
        !draft.clientId
          ? "Pick a client or project first"
          : todoState?.loading
            ? "Loading todos..."
            : "Task notes"
      }
      disabled={!draft.clientId || Boolean(todoState?.loading)}
      style={stack ? undefined : { flex: "2 1 240px" }}
    />
  );

  const hoursInput = (
    <input
      value={draft.hours}
      onChange={(e) => patch({ hours: e.target.value })}
      placeholder={selectedCount > 1 ? "Hours (split)" : "Hours"}
      type="number"
      min="0"
      step="0.5"
      aria-label={selectedCount > 1 ? "Hours, split across selected todos" : "Hours"}
      style={stack ? { flex: 1 } : { width: 90 }}
    />
  );

  const startInput = (
    <input
      type="time"
      value={draft.startTime}
      onChange={(e) => patch({ startTime: e.target.value })}
      aria-label="Start time"
      title="Start time (optional)"
      className="ops-time"
      style={stack ? { flex: 1 } : undefined}
    />
  );

  // Meeting escape sits under the picker as a full-width control so it cannot
  // wrap off the 320px calendar popover the way a 12px "Type it instead" link did.
  // Shown whenever there is a Basecamp event to pick — including the one-event
  // days that used to look picker-only.
  const meetingToggle =
    meeting && hasEvents ? (
      <button
        type="button"
        className="fc-type-instead"
        onClick={() =>
          patch({
            manual: !draft.manual,
            notes: "",
            eventId: "",
            clientId: "",
            client: "",
          })
        }
      >
        {draft.manual ? "Pick a meeting instead" : "Type it instead"}
      </button>
    ) : null;

  const workToggle =
    !meeting && draft.clientId && todos.length > 0 ? (
      <button
        type="button"
        className="linklike"
        style={{ fontSize: 12 }}
        onClick={() =>
          patch({ manual: !draft.manual, notes: "", todoIds: [], listId: "" })
        }
      >
        {draft.manual ? "Pick a todo instead" : "Type it instead"}
      </button>
    ) : null;

  const addLabel = meeting
    ? "Add meeting"
    : selectedCount > 1
      ? `Add ${selectedCount} tasks`
      : "Add task";

  if (stack) {
    return (
      <div className="ops-day-add-form">
        {modeToggle}
        {/* Typed meetings wait until complete to name a client and land on
            that Basecamp calendar. Picked ones already have an event. */}
        {meeting ? meetingField : clientSelect}
        {meetingToggle}
        {meeting ? null : taskField}
        <div className="row" style={{ gap: 6 }}>
          {startInput}
          {hoursInput}
          <button className="btn btn-sm" onClick={onAdd} disabled={busy}>
            {busy ? "Adding…" : addLabel}
          </button>
        </div>
        {workToggle}
        {listPicker}
        {hint ? (
          <p className="muted" style={{ fontSize: 11, margin: "2px 0 0" }}>
            {hint}
          </p>
        ) : null}
        {onCancel ? (
          <button className="btn btn-ghost btn-sm" onClick={onCancel}>
            Cancel
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div style={{ marginTop: 4 }}>
      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        {modeToggle}
        {meeting ? meetingField : clientSelect}
        {meeting ? null : taskField}
        {startInput}
        {hoursInput}
        <button className="btn btn-sm" onClick={onAdd} disabled={busy}>
          {busy ? "Adding…" : addLabel}
        </button>
        {onCancel ? (
          <button className="btn btn-ghost btn-sm" onClick={onCancel}>
            Cancel
          </button>
        ) : null}
      </div>
      {meetingToggle}
      {listPicker}
      {workToggle || hint ? (
        <div className="row" style={{ gap: 10, marginTop: 6, flexWrap: "wrap", alignItems: "center" }}>
          {workToggle}
          {hint ? (
            <span className="muted" style={{ fontSize: 12 }}>
              {hint}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Small floating panel anchored to a calendar cell.
 *
 * Clicking 2pm on Thursday used to open a full-width form underneath a grid
 * twelve hours tall, which put it off the bottom of the screen and nowhere near
 * the hour that was clicked. This opens where the click landed, and flips above
 * or left when it would otherwise run off the viewport.
 *
 * Closes on Escape or a click outside, which is what a popover has to do to be
 * dismissible without hunting for a Cancel button.
 */
function SlotPopover({
  anchor,
  title,
  onClose,
  children,
}: {
  anchor: { x: number; y: number };
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [placed, setPlaced] = useState<{ left: number; top: number } | null>(null);

  // Measured after mount, because how far it can drop or how far right it can sit
  // depends on how tall and wide the form turned out to be. Re-place when the
  // form grows (typed-meeting fields, optional client) so it stays on screen.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    function place() {
      const node = ref.current;
      if (!node) return;
      const rect = node.getBoundingClientRect();
      const margin = 12;
      const width = rect.width || 320;
      const height = rect.height || 260;
      let left = anchor.x - width / 2;
      left = Math.max(margin, Math.min(window.innerWidth - width - margin, left));
      let top = anchor.y + 6;
      if (top + height > window.innerHeight - margin) {
        top = Math.max(margin, anchor.y - height - 30);
      }
      setPlaced((prev) =>
        prev && prev.left === left && prev.top === top ? prev : { left, top }
      );
    }
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => ro.disconnect();
  }, [anchor.x, anchor.y]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    function onDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    }
    document.addEventListener("keydown", onKey);
    // Deferred a tick: the click that opened this is still travelling, and
    // without the delay it closes the popover the instant it appears.
    const timer = setTimeout(() => document.addEventListener("mousedown", onDown), 0);
    return () => {
      document.removeEventListener("keydown", onKey);
      clearTimeout(timer);
      document.removeEventListener("mousedown", onDown);
    };
  }, [onClose]);

  return (
    <div
      ref={ref}
      className="fc-slot-pop"
      role="dialog"
      aria-label={`Add a task on ${title}`}
      style={
        placed
          ? { left: placed.left, top: placed.top }
          : { left: anchor.x, top: anchor.y + 6, visibility: "hidden" }
      }
    >
      <div className="fc-slot-pop-head">
        <strong>{title}</strong>
        <button type="button" onClick={onClose} aria-label="Close">
          ×
        </button>
      </div>
      {children}
    </div>
  );
}

type View = "today" | "list" | "calendar" | "tasks";

// The old Week day-column board is gone. Bookmarks with ?view=week (or
// anything unrecognised) land on the same default as a fresh visit: Today
// for this week, List when looking at another week.
function parseForecastView(raw: string | null, weekStart: string): View {
  if (raw === "today" || raw === "list" || raw === "calendar" || raw === "tasks") {
    return raw;
  }
  return isCurrentWeek(weekStart) ? "today" : "list";
}

/**
 * Column headers for the list rows.
 *
 * The row is a flex line rather than a grid, so its two flexible columns
 * (client and task) only line up with these labels if the header carries
 * siblings of the same width on either side of them. That is why the
 * right-hand controls are mirrored here as inert copies instead of being left
 * out: without them the freed space goes to client and task, and every label
 * slides right. The copies reuse the real control classes so they keep pace if
 * that CSS moves.
 *
 * They cannot follow the labels, though. A task with time on the Basecamp
 * timesheet reads "0.8h logged" where this reads "Log time", and runs a little
 * wider. Rows like that already sit slightly out of step with each other for
 * the same reason, so the header follows the common case.
 *
 * Only Client, Task and Hours get a label. The start time stays bare
 * on purpose: it is there to place the task on the calendar tab, not to be
 * read down the column.
 */
type ForecastLook = "quiet" | "pages" | "agenda";

const FORECAST_LOOKS: Array<{ id: ForecastLook; label: string; hint: string }> = [
  { id: "quiet", label: "Quiet list", hint: "Work first, chrome later" },
  { id: "pages", label: "Task first", hint: "Name, then client" },
  { id: "agenda", label: "Day agenda", hint: "A day, not a spreadsheet" },
];

function fitTaskNotes(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = "auto";
  el.style.height = `${el.scrollHeight}px`;
}

function ListColumnHeaders({ look }: { look: ForecastLook }) {
  const taskFirst = look === "pages";
  return (
    <div className="ops-list-head" aria-hidden="true">
      <span className="ops-list-lead">
        <span className="ops-list-check-spacer" />
        <span className={taskFirst ? "ops-list-head-task" : "ops-list-head-client"}>
          {taskFirst ? "Task" : "Client"}
        </span>
      </span>
      <span className={taskFirst ? "ops-list-head-client" : "ops-list-head-task"}>
        {taskFirst ? "Client" : "Task"}
      </span>
      <span className="ops-list-head-hours">Hours</span>
      <span className="ops-row-actions">
        <button type="button" className="fc-timer-btn" tabIndex={-1} disabled>
          <span className="fc-timer-icon" />
          Start task
        </button>
        <div className="fc-move">
          <button type="button" className="fc-log-pill" tabIndex={-1} disabled>
            Log time
          </button>
        </div>
        <button type="button" className="fc-subtask-btn" tabIndex={-1} disabled>
          Subtask
        </button>
        <div className="fc-move">
          <button type="button" className="fc-move-btn" tabIndex={-1} disabled>
            Move
          </button>
        </div>
        <button type="button" className="ops-row-remove" tabIndex={-1} disabled>
          &times;
        </button>
      </span>
    </div>
  );
}

function CollapsedAdd({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  if (open) {
    return (
      <div className="ops-list-add is-open">
        {children}
        <button type="button" className="fc-add-cancel" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    );
  }
  return (
    <button type="button" className="fc-add-quiet" onClick={() => setOpen(true)}>
      <span className="fc-add-quiet-mark" aria-hidden="true">
        +
      </span>
      Add a task
    </button>
  );
}

function formatTrackedHours(n: number): string {
  const rounded = Math.round(n * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

function TrackedWeekBar({
  loggedHours,
  capacity,
  pct,
  weekText,
  internalHours = 0,
}: {
  loggedHours: number;
  capacity: number;
  pct: number;
  weekText: string;
  internalHours?: number;
}) {
  const shown = formatTrackedHours(loggedHours);
  const full = capacity > 0 && loggedHours >= capacity;
  const over = capacity > 0 && loggedHours > capacity;
  return (
    <div className={`fc-tracked ${over ? "is-over" : full ? "is-full" : ""}`}>
      <div className="fc-tracked-head">
        <span className="fc-tracked-label">
          Tracked · {weekText}
          {internalHours > 0 ? (
            <span className="muted"> · {formatTrackedHours(internalHours)}h Internal</span>
          ) : null}
        </span>
        <strong>
          <b>{shown}</b>
          <span> / {capacity}h</span>
        </strong>
      </div>
      <div
        className="fc-tracked-track"
        role="img"
        aria-label={`${shown} of ${capacity} hours tracked this week`}
      >
        <div className="fc-tracked-fill" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function TrackedDayBars({
  today,
  days,
  loggedByDate,
  syncByDate,
}: {
  today: string;
  days: string[];
  loggedByDate: Record<string, number>;
  syncByDate: Record<string, ForecastSyncDayHours>;
}) {
  const capacity = DAILY_CAPACITY_HOURS;
  return (
    <div className="fc-tracked-days">
      {days.map((date) => {
        const logged = loggedByDate[date] || 0;
        const sync = syncByDate[date]?.hours || 0;
        const internal = Math.min(sync, syncByDate[date]?.internalHours || 0);
        const clientSync = Math.max(0, Math.round((sync - internal) * 100) / 100);
        const total = dayBarHours(logged, sync);
        const shown = formatTrackedHours(total);
        const loggedPct = capacity ? Math.min(100, (logged / capacity) * 100) : 0;
        const clientPct = capacity
          ? Math.min(Math.max(0, 100 - loggedPct), (clientSync / capacity) * 100)
          : 0;
        const internalPct = capacity
          ? Math.min(Math.max(0, 100 - loggedPct - clientPct), (internal / capacity) * 100)
          : 0;
        const full = total >= capacity;
        const over = total > capacity;
        const name = dayName(date);
        const syncNote =
          sync > 0 ? `, including ${formatTrackedHours(sync)} synced from SEO Ops` : "";
        return (
          <div
            key={date}
            aria-current={date === today ? "date" : undefined}
            className={`fc-tracked fc-tracked-day ${over ? "is-over" : full ? "is-full" : ""}`}
          >
            <div className="fc-tracked-head">
              <span className="fc-tracked-label">
                {name.slice(0, 3)}
                <span className="fc-tracked-date">{dayShortDate(date)}</span>
              </span>
              <strong>
                <b>{shown}</b>
                <span> / {capacity}h</span>
              </strong>
            </div>
            <div
              className="fc-tracked-track"
              role="img"
              aria-label={`${shown} of ${capacity} hours on ${name}${syncNote}`}
            >
              {loggedPct > 0 ? (
                <div className="fc-tracked-fill" style={{ width: `${loggedPct}%` }} />
              ) : null}
              {clientPct > 0 ? (
                <div className="fc-tracked-fill is-sync" style={{ width: `${clientPct}%` }} />
              ) : null}
              {internalPct > 0 ? (
                <div className="fc-tracked-fill is-internal" style={{ width: `${internalPct}%` }} />
              ) : null}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default function PersonForecastPage() {
  const router = useRouter();
  const { person } = useParams<{ person: string }>();
  const searchParams = useSearchParams();

  const [week, setWeek] = useState(searchParams.get("week") || currentWeek());
  const [view, setView] = useState<View>(() =>
    parseForecastView(searchParams.get("view"), searchParams.get("week") || currentWeek())
  );
  const [data, setData] = useState<Data | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [addingFor, setAddingFor] = useState<string | null>(null);
  // Whose weeks this session may open. "*" or more than one slug means they
  // get the team board link and a person switcher (Roy seeing Saqib, etc.).
  const [forecastSubjects, setForecastSubjects] = useState<
    "*" | Array<{ slug: string; label: string }>
  >([]);
  const [noteDraft, setNoteDraft] = useState("");
  const [noteSaving, setNoteSaving] = useState(false);
  const [clients, setClients] = useState<ClientOption[]>([]);
  // Internal MEG Basecamp projects (HQs, team workspaces, etc.) that aren't
  // rev_clients but still have todos worth forecasting against. Merged into
  // the same picker with an "internal:" prefixed id so ensureTodos knows to
  // hit /api/forecast/todos?project= instead of ?client=.
  const [internalProjects, setInternalProjects] = useState<ClientOption[]>([]);
  const [todosByClient, setTodosByClient] = useState<Record<string, TodoState>>({});
  // Meeting picker contents, keyed by the day being added to rather than by
  // client, because a meeting is scoped to a date and often has no client.
  const [eventsByDate, setEventsByDate] = useState<Record<string, EventState>>({});
  // Manual refresh of the Basecamp schedule cache. It syncs itself on boot when
  // stale, but a meeting added this morning would not show until then, and this
  // page is now the only place that cache is used.
  const [syncingEvents, setSyncingEvents] = useState(false);
  const [syncingProjects, setSyncingProjects] = useState(false);
  const [canLinkAll, setCanLinkAll] = useState(false);
  const [linkingAll, setLinkingAll] = useState(false);
  const [linkAllNote, setLinkAllNote] = useState("");
  // A quiet line when Basecamp was rate-limited or unreachable. Not a banner.
  const [projectsNote, setProjectsNote] = useState("");
  const [syncingGoogle, setSyncingGoogle] = useState(false);
  // taskId -> hours typed into that task's "log time" box. Logging is explicit:
  // the hours go onto a client-visible Basecamp timesheet and can't be unsent,
  // so ticking a task never posts on its own.
  const [logDrafts, setLogDrafts] = useState<Record<string, string>>({});
  // Day the hours should land on in Basecamp. Defaults to the row's date when
  // the log popup or finish card opens, so a forgotten yesterday still logs as
  // yesterday unless somebody picks another day.
  const [logDates, setLogDates] = useState<Record<string, string>>({});
  const [logExpanded, setLogExpanded] = useState<Record<string, boolean>>({});
  // Same shape as logExpanded: MoveMenu is declared inside this page, so a
  // timer tick remounts it every second. Local open state would snap shut;
  // keeping it here survives those remounts the way Log time already does.
  const [moveExpanded, setMoveExpanded] = useState<Record<string, boolean>>({});
  const [addingSubtask, setAddingSubtask] = useState<Record<string, boolean>>(
    {}
  );
  const [logging, setLogging] = useState<string | null>(null);
  // Task the log card is open for. Completing still asks; the row pill can
  // also open it, which is how unlinked rows log time without ticking done.
  const [logAsk, setLogAsk] = useState<string | null>(null);
  const [logAskMode, setLogAskMode] = useState<"complete" | "manual">("complete");
  // Destination picked on the finish card when the row itself has none.
  const [logLinkClientId, setLogLinkClientId] = useState("");
  const [logLinkTodoId, setLogLinkTodoId] = useState("");
  // Unlinked work can be a typed meeting from before kind was stored. The
  // finish card offers "This was a meeting" so those rows still go on a
  // calendar instead of forcing a to-do.
  const [logAskAsMeeting, setLogAskAsMeeting] = useState(false);
  const [saving, setSaving] = useState(false);
  // Ticks once a second, but only while something is being timed, so a page left
  // open on a quiet week re-renders no more than it used to.
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [timerBusy, setTimerBusy] = useState<string | null>(null);
  // Task currently being dragged, and the day it's hovering over. Both are
  // needed: the card dims itself, and only the hovered day highlights.
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropDay, setDropDay] = useState<string | null>(null);
  // What the calendar is currently receiving: an existing row being moved, or a
  // Basecamp to-do being booked for the first time. Held here rather than on the
  // drag event because dragover can't read dataTransfer, and the grid needs to
  // know mid-drag how long the thing it's about to place is.
  const [drag, setDrag] = useState<ForecastDrag | null>(null);
  // Viewport position of the calendar cell that was clicked, so the add form can
  // open as a popover there. Null in every other view, which uses inline forms.
  const [addAnchor, setAddAnchor] = useState<{ x: number; y: number } | null>(null);
  // Calendar block being edited, and where on screen it was clicked.
  const [editing, setEditing] = useState<
    { id: string; at: { x: number; y: number } } | null
  >(null);
  // Which client the queue sidebar is showing Basecamp to-dos for, and how many
  // hours a dragged-in to-do should book.
  const [queueClientId, setQueueClientId] = useState("");
  const [queueHours, setQueueHours] = useState("1");
  // List view's assigned strip starts collapsed: it is a drawer above the week,
  // not a permanent panel like the calendar's sidebar.
  const [assignedOpen, setAssignedOpen] = useState(false);
  // A rescheduled task leaves the week you are looking at, so it would otherwise
  // just vanish. This names what moved and offers it back.
  const [moved, setMoved] = useState<
    { id: string; label: string; from: string } | null
  >(null);
  const [planning, setPlanning] = useState(false);
  const [undoingPlan, setUndoingPlan] = useState(false);
  const [planNotice, setPlanNotice] = useState("");
  const [look, setLook] = useState<ForecastLook>("quiet");
  // Everything Basecamp says is assigned to this person, across every project.
  // Fetched once per visit: it is one request and it backs the queue's default
  // view, so nobody has to pick a client to find their own work.
  const [assigned, setAssigned] = useState<AssignedSource>({
    loading: true,
    assignments: [],
    reason: null,
  });
  // Tasks view: which assignment is mid complete / mid schedule, so the row
  // can disable its controls without locking the whole list.
  const [tasksBusyId, setTasksBusyId] = useState<string | null>(null);
  const [tasksSchedulingId, setTasksSchedulingId] = useState<string | null>(null);

  function draftFor(date: string): Draft {
    return drafts[date] || emptyDraft;
  }
  function setDraft(date: string, patch: Partial<Draft>) {
    setDrafts((d) => ({ ...d, [date]: { ...(d[date] || emptyDraft), ...patch } }));
  }

  function applyPicker(json: {
    clients?: Array<{ id: string; name: string; unlinked?: boolean }>;
    internals?: Array<{ id: string; name: string }>;
    warning?: string | null;
  }) {
    if (Array.isArray(json.clients)) {
      setClients(
        json.clients
          .map((c) => ({ id: c.id, name: c.name, unlinked: Boolean(c.unlinked) }))
          .sort((a, b) => a.name.localeCompare(b.name))
      );
    }
    if (Array.isArray(json.internals)) {
      setInternalProjects(
        json.internals.map((p) => ({
          id: `internal:${p.id}`,
          name: p.name,
          internal: true,
        }))
      );
    }
    setProjectsNote(typeof json.warning === "string" ? json.warning : "");
  }

  // silent = true skips the loading indicator so the whole task list doesn't
  // unmount (and the page doesn't jump to the top) after a checkbox toggle
  // or field edit refetches in the background.
  async function load(w: string, opts?: { silent?: boolean }) {
    if (!opts?.silent) setLoading(true);
    const res = await fetch(`/api/forecast/${person}?week=${w}`);
    if (res.status === 401) {
      router.push("/login");
      return;
    }
    if (!res.ok) {
      setError("Failed to load.");
      setLoading(false);
      return;
    }
    const json = await res.json();
    setData(json);
    setNoteDraft(json.note || "");
    setLoading(false);
  }

  async function saveNote() {
    setNoteSaving(true);
    await fetch(`/api/forecast/${person}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ week, note: noteDraft }),
    });
    setNoteSaving(false);
  }

  useEffect(() => {
    load(week);
    router.replace(`/admin/forecast/${person}?week=${week}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [week, person]);
  useEffect(() => {
    fetch("/api/auth")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data?.authenticated) return;
        if (data.forecastSubjects === "*") {
          setForecastSubjects("*");
        } else if (Array.isArray(data.forecastSubjects)) {
          setForecastSubjects(data.forecastSubjects);
        }
        setCanLinkAll(data.role === "admin");
      })
      .catch(() => {});
  }, []);
  const loadAssigned = useCallback(async () => {
    setAssigned((a) => ({ ...a, loading: true }));
    try {
      const res = await fetch(`/api/forecast/assignments?person=${person}`);
      const json = res.ok ? await res.json() : null;
      setAssigned({
        loading: false,
        assignments: Array.isArray(json?.assignments) ? json.assignments : [],
        reason: json?.reason ?? (res.ok ? null : "failed"),
      });
    } catch {
      setAssigned({ loading: false, assignments: [], reason: "failed" });
    }
  }, [person]);

  useEffect(() => {
    if (!person) return;
    void loadAssigned();
  }, [person, loadAssigned]);

  useEffect(() => {
    if (!person) return;
    fetch(`/api/forecast/projects?person=${person}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((json) => {
        if (!json) return;
        applyPicker(json);
      })
      .catch(() => {});
  }, [person]);

  // Client picker contents: revenue clients first, then internal Basecamp
  // projects (HQs, team workspaces) that have todos but aren't billing clients.
  const pickerClients = useMemo(
    () => [...clients, ...internalProjects],
    [clients, internalProjects]
  );

  // Basecamp is slow enough that this is fetched once per client and reused
  // across every day's form for the rest of the visit.
  // Which clients have already been requested this visit. This is a ref, not
  // state, because it has to be readable synchronously: a setState updater runs
  // during render, so a flag assigned inside one is still unset on the next line
  // and the fetch below never fires — which left the picker stuck on
  // "Loading todos..." forever with no request ever sent.
  const requestedTodos = useRef<Set<string>>(new Set());
  // Bumped when a link replaces an in-flight "no project" read, so the older
  // response cannot paint over the todos that come back afterwards.
  const todoFetchGen = useRef<Record<string, number>>({});

  const ensureTodos = useCallback(
    async (clientId: string) => {
      if (!clientId) return;
      if (requestedTodos.current.has(clientId)) return;
      requestedTodos.current.add(clientId);
      const gen = (todoFetchGen.current[clientId] || 0) + 1;
      todoFetchGen.current[clientId] = gen;
      setTodosByClient((prev) => ({
        ...prev,
        [clientId]: {
          loading: true,
          todos: [],
          assignedCount: 0,
          projectId: "",
          reason: null,
        },
      }));
      try {
        const projectId = pickerProjectId(clientId);
        const query = projectId
          ? `project=${encodeURIComponent(projectId)}`
          : `client=${encodeURIComponent(clientId)}`;
        const res = await fetch(`/api/forecast/todos?person=${person}&${query}`);
        const json = res.ok ? await res.json() : null;
        if (todoFetchGen.current[clientId] !== gen) return;
        if (!res.ok) requestedTodos.current.delete(clientId);
        setTodosByClient((prev) => ({
          ...prev,
          [clientId]: {
            loading: false,
            todos: Array.isArray(json?.todos) ? json.todos : [],
            assignedCount: Number(json?.assignedCount) || 0,
            projectId: json?.projectId || "",
            reason: json?.reason ?? (res.ok ? null : "failed"),
          },
        }));
      } catch {
        if (todoFetchGen.current[clientId] !== gen) return;
        // Drop the marker so re-picking the client retries rather than being
        // stuck with a failed result for the rest of the visit.
        requestedTodos.current.delete(clientId);
        setTodosByClient((prev) => ({
          ...prev,
          [clientId]: {
            loading: false,
            todos: [],
            assignedCount: 0,
            projectId: "",
            reason: "failed",
          },
        }));
      }
    },
    [person]
  );

  const pickGen = useRef<Record<string, number>>({});

  function adoptLinkedClient(row: { clientId: string; clientName: string; projectId: string }) {
    if (!row.clientId) return;
    setClients((prev) => {
      const next = prev.filter(
        (c) => c.id !== row.clientId && c.id !== `project:${row.projectId}`
      );
      next.push({ id: row.clientId, name: row.clientName });
      next.sort((a, b) => a.name.localeCompare(b.name));
      return next;
    });
  }

  // A project with no client yet is linked, or a forecasting client is created,
  // at the moment someone picks it. Internal workspaces stay projects.
  async function resolvePickerChoice(clientId: string): Promise<{
    clientId: string;
    name: string;
    projectId: string;
  }> {
    const hit = pickerClients.find((c) => c.id === clientId);
    const name = hit?.name || "";
    const direct = pickerProjectId(clientId);
    if (!clientId.startsWith("project:")) {
      return { clientId, name, projectId: direct };
    }
    const res = await fetch(`/api/forecast/projects?person=${person}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "ensure", projectId: direct }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok || !json || json.ok === false) {
      setError(
        (json && typeof json.error === "string" && json.error) ||
          "Couldn't open that project. You can still type the task."
      );
      return { clientId, name, projectId: direct };
    }
    if (json.internal) {
      return {
        clientId: `internal:${json.projectId || direct}`,
        name: json.clientName || name,
        projectId: json.projectId || direct,
      };
    }
    if (json.clientId) {
      adoptLinkedClient({
        clientId: json.clientId,
        clientName: json.clientName || name,
        projectId: json.projectId || direct,
      });
      return {
        clientId: json.clientId,
        name: json.clientName || name,
        projectId: json.projectId || direct,
      };
    }
    return {
      clientId,
      name: json.clientName || name,
      projectId: json.projectId || direct,
    };
  }

  async function pickClient(date: string, clientId: string) {
    const gen = (pickGen.current[date] || 0) + 1;
    pickGen.current[date] = gen;
    const resolved = await resolvePickerChoice(clientId);
    if (pickGen.current[date] !== gen) return;
    const current = draftFor(date);
    // Completing is when a typed meeting names its client. Don't wipe notes.
    if (current.mode === "meeting") {
      setDraft(date, {
        clientId: resolved.clientId,
        client: resolved.name,
        projectId: resolved.projectId,
      });
      if (!resolved.projectId) ensureTodos(resolved.clientId);
      return;
    }
    // Changing client invalidates whatever task was picked for the old one.
    setDraft(date, {
      clientId: resolved.clientId,
      client: resolved.name,
      notes: "",
      todoIds: [],
      projectId: resolved.projectId,
      manual: false,
      listId: "",
    });
    ensureTodos(resolved.clientId);
  }

  function refreshLinkedClients(clientIds: string[]) {
    for (const clientId of clientIds) {
      if (!requestedTodos.current.has(clientId)) continue;
      requestedTodos.current.delete(clientId);
      void ensureTodos(clientId);
    }
  }

  // Meetings come from the local basecamp_events cache, so this is a cheap read
  // and re-fetching on every switch into meeting mode keeps it current without a
  // "requested" marker of its own.
  const ensureEvents = useCallback(
    async (date: string) => {
      setEventsByDate((prev) => ({
        ...prev,
        [date]: prev[date] || { loading: true, mine: [], others: [], reason: null },
      }));
      try {
        const res = await fetch(
          `/api/forecast/events?person=${person}&date=${encodeURIComponent(date)}`
        );
        const json = res.ok ? await res.json() : null;
        setEventsByDate((prev) => ({
          ...prev,
          [date]: {
            loading: false,
            mine: Array.isArray(json?.mine) ? json.mine : [],
            others: Array.isArray(json?.others) ? json.others : [],
            reason: json?.reason ?? (res.ok ? null : "failed"),
          },
        }));
      } catch {
        setEventsByDate((prev) => ({
          ...prev,
          [date]: { loading: false, mine: [], others: [], reason: "failed" },
        }));
      }
    },
    [person]
  );

  async function resyncGoogle() {
    setSyncingGoogle(true);
    setError("");
    const res = await fetch(`/api/forecast/${person}/google`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ week }),
    });
    const json = await res.json().catch(() => null);
    setSyncingGoogle(false);
    if (!res.ok || json?.pull?.ok === false) {
      setError(json?.pull?.error || json?.error || "Could not resync Google Calendar.");
      return;
    }
    await load(week, { silent: true });
  }

  async function syncMeetings() {
    setSyncingEvents(true);
    setError("");
    const res = await fetch("/api/basecamp/events", { method: "POST" });
    setSyncingEvents(false);
    if (!res.ok) {
      const json = await res.json().catch(() => null);
      setError(json?.error || "Could not sync Basecamp meetings.");
      return;
    }
    // Drop the cached picker contents so the next open re-reads the fresh table.
    setEventsByDate({});
  }

  async function syncProjects() {
    setSyncingProjects(true);
    setError("");
    const res = await fetch(`/api/forecast/projects?person=${person}`, { method: "POST" });
    setSyncingProjects(false);
    if (!res.ok) {
      const json = await res.json().catch(() => null);
      setError(json?.error || "Could not sync Basecamp projects.");
      return;
    }
    const json = await res.json().catch(() => null);
    if (json) applyPicker(json);
  }

  async function linkAllProjects() {
    setLinkingAll(true);
    setError("");
    const res = await fetch("/api/admin/basecamp-link-all", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dryRun: false }),
    });
    const json = await res.json().catch(() => null);
    setLinkingAll(false);
    setLinkAllNote(
      (json && typeof json.summary === "string" && json.summary) ||
        (json && typeof json.error === "string" && json.error) ||
        "Couldn't link projects."
    );
    if (!res.ok) return;
    const picker = await fetch(`/api/forecast/projects?person=${person}`);
    const next = picker.ok ? await picker.json().catch(() => null) : null;
    if (next) applyPicker(next);
  }

  // Switching mode clears whatever was picked under the old one, so a half-filled
  // work row can't be submitted as a meeting or the reverse.
  function pickMode(date: string, mode: DraftMode) {
    setDraft(date, {
      mode,
      notes: "",
      hours: "",
      todoIds: [],
      projectId: "",
      eventId: "",
      clientId: "",
      client: "",
      manual: false,
      listId: "",
    });
    if (mode === "meeting") ensureEvents(date);
  }

  const running = useMemo(
    () =>
      (data?.tasks || [])
        .filter((t) => isRunning(t))
        .sort((a, b) => a.timer_started_at.localeCompare(b.timer_started_at)),
    [data]
  );
  useEffect(() => {
    if (!running.length) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);
  // The corner dock lives in AppShell. Stopping it from another page (or this
  // one) has to refresh the rows here, or the in-row clock would keep running.
  useEffect(() => {
    function onChanged() {
      setNowMs(Date.now());
      load(week, { silent: true });
    }
    window.addEventListener(FORECAST_TIMER_CHANGED, onChanged);
    return () => window.removeEventListener(FORECAST_TIMER_CHANGED, onChanged);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [week, person]);

  const days = useMemo(() => weekdays(week), [week]);
  const today = todayYmd();
  // Which day a queued item lands on when nobody picked an hour for it: today
  // while you're looking at this week, otherwise the Monday of the week on
  // screen, so a to-do queued for next week doesn't quietly land in this one.
  const queueDay = days.includes(today) ? today : days[0];
  const progress = useMemo(() => {
    const all = data?.tasks || [];
    const done = all.filter((t) => t.completed).length;
    return { done, total: all.length, pct: all.length ? Math.round((done / all.length) * 100) : 0 };
  }, [data]);
  // Hours split into done vs still planned, both as a share of the weekly
  // capacity, so one track shows progress and load at once.
  //
  // `loggedHours` is Basecamp timesheet time on days in this week, keyed by
  // the day the hours were written — not where the task currently sits. The
  // local timer is tracked_seconds and is ignored here. SEO Ops actuals add
  // once, from syncTrackedHours. The day bars draw syncByDate beside the
  // timesheet and that slice is not added again here.
  const gauge = useMemo(() => {
    const all = data?.tasks || [];
    const capacity = data?.capacity || 40;
    const taskDone = all.filter((t) => t.completed).reduce((s, t) => s + t.hours, 0);
    const taskHours = all.reduce((s, t) => s + t.hours, 0);
    const syncTracked = data?.syncTrackedHours || 0;
    const syncForecast = data?.syncForecastHours || 0;
    const doneHours = Math.round((taskDone + syncTracked) * 100) / 100;
    const totalHours = Math.round((taskHours + syncForecast) * 100) / 100;
    const loggedFromDays = Object.values(data?.loggedByDate || {}).reduce((s, n) => s + n, 0);
    const loggedHours = Math.round((loggedFromDays + syncTracked) * 100) / 100;
    const openHours = totalHours - doneHours;
    const pct = capacity ? Math.round((totalHours / capacity) * 100) : 0;
    return {
      capacity,
      doneHours,
      openHours,
      totalHours,
      loggedHours,
      pct,
      // Bars are capped at the track width; the percentage still reads over 100.
      donePct: capacity ? Math.min(100, (doneHours / capacity) * 100) : 0,
      openPct: capacity ? Math.min(100 - Math.min(100, (doneHours / capacity) * 100), (openHours / capacity) * 100) : 0,
      loggedPct: totalHours > 0 ? Math.min(100, (loggedHours / totalHours) * 100) : 0,
      // Timesheet hours against the 40h week, independent of how many hours were planned.
      trackedPct: capacity ? Math.min(100, (loggedHours / capacity) * 100) : 0,
      over: totalHours > capacity,
      // Short of this week's planned hours — not of the 40h capacity, which is
      // a load target, not a timesheet quota.
      loggedShort: totalHours > 0 && loggedHours < totalHours,
      loggedCaught: totalHours > 0 && loggedHours >= totalHours,
      clear: all.length > 0 && doneHours === totalHours,
    };
  }, [data]);
  const tasksByDay = useMemo(() => {
    const map = new Map<string, Task[]>();
    for (const t of data?.tasks || []) {
      const list = map.get(t.task_date) || [];
      list.push(t);
      map.set(t.task_date, list);
    }
    return map;
  }, [data]);
  const syncItemsByDay = useMemo(() => {
    const map = new Map<string, ForecastSyncItemView[]>();
    for (const item of data?.syncItems || []) {
      const list = map.get(item.date) || [];
      list.push(item);
      map.set(item.date, list);
    }
    return map;
  }, [data]);

  // Tasks view: which Basecamp recordings are already booked on any week, so
  // scheduling next week still counts as booked while this week's calendar is open.
  const forecastTaskByRecording = useMemo(() => {
    const map = new Map<string, { id: string; completed: boolean; taskDate: string }>();
    for (const b of data?.bookings || []) {
      if (!b.recordingId) continue;
      map.set(b.recordingId, {
        id: b.id,
        completed: Boolean(b.completed),
        taskDate: b.taskDate,
      });
    }
    for (const t of data?.tasks || []) {
      const recording = t.basecamp_step_id || t.basecamp_todo_id;
      if (!recording) continue;
      map.set(recording, {
        id: t.id,
        completed: Boolean(t.completed),
        taskDate: t.task_date,
      });
    }
    return map;
  }, [data]);

  async function addTask(date: string) {
    const draft = draftFor(date);
    const hours = Number(draft.hours);
    const meeting = draft.mode === "meeting";
    const state = todosByClient[draft.clientId];
    const selected = meeting
      ? []
      : todosInOrder(state?.todos || [], draft.todoIds);

    if (meeting) {
      if (!draft.notes.trim()) {
        setError("Pick a meeting, or type what it is.");
        return;
      }
    } else if (!draft.client.trim()) {
      setError("Pick a client for that task.");
      return;
    } else if (!draft.manual && (state?.todos.length || 0) > 0 && selected.length === 0) {
      setError("Pick at least one todo, or type it instead.");
      return;
    }
    if (!Number.isFinite(hours) || hours <= 0) {
      setError(
        meeting
          ? "Enter how long that meeting runs."
          : selected.length > 1
            ? "Enter how many hours to split across those todos."
            : "Enter how many hours that task should take."
      );
      return;
    }
    const startTime = parseTimeInput(draft.startTime);

    const rows: Array<{
      notes: string;
      hours: number;
      todoId: string;
      stepId: string;
      eventId: string;
      startTime: string;
    }> = [];
    if (meeting || draft.manual || selected.length === 0) {
      rows.push({
        notes: draft.notes,
        hours,
        todoId: "",
        stepId: "",
        eventId: meeting ? draft.eventId : "",
        startTime,
      });
    } else {
      const slices = splitHours(hours, selected.length);
      if (slices.some((h) => h <= 0)) {
        setError(
          `Enter at least ${minHoursForTodos(selected.length)} hours to split across ${selected.length} todos.`
        );
        return;
      }
      const starts = staggerStartTimes(startTime, slices);
      for (let i = 0; i < selected.length; i++) {
        // A subtask sends both ids: the step is what gets ticked off, its parent
        // to-do is what hours can be logged against.
        const link = queueTodoLinkage(selected[i]);
        rows.push({
          notes: queueTodoNotes(selected[i]),
          hours: slices[i],
          todoId: link.basecampTodoId,
          stepId: link.basecampStepId,
          eventId: "",
          startTime: starts[i],
        });
      }
    }

    setError("");
    setSaving(true);
    const projectId = meeting
      ? draft.projectId || state?.projectId || ""
      : state?.projectId || draft.projectId || "";
    const results = await Promise.all(
      rows.map(async (row) => {
        const res = await fetch(`/api/forecast/${person}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            taskDate: date,
            client: draft.client,
            clientId: draft.clientId,
            notes: row.notes,
            hours: row.hours,
            basecampTodoId: row.todoId,
            basecampStepId: row.stepId,
            basecampProjectId: projectId,
            basecampEventId: row.eventId,
            basecampTodolistId: !meeting && !row.todoId ? draft.listId : undefined,
            startTime: row.startTime,
            kind: meeting ? "meeting" : "work",
          }),
        });
        const json = await res.json().catch(() => null);
        return { ok: res.ok, json };
      })
    );
    setSaving(false);
    const failed = results.find((res) => !res.ok);
    if (failed) {
      setError(
        (failed.json && typeof failed.json.error === "string" && failed.json.error) ||
          (rows.length > 1
            ? "Could not add some of those tasks. Refresh and try the ones that are missing."
            : meeting
              ? "Could not add that meeting."
              : "Could not add that task.")
      );
      load(week, { silent: true });
      return;
    }
    setDrafts((d) => ({ ...d, [date]: emptyDraft }));
    setAddingFor(null);
    setAddAnchor(null);
    load(week, { silent: true });
  }

  async function removeTask(id: string) {
    const res = await fetch(`/api/forecast/${person}/${id}`, { method: "DELETE" });
    if (!res.ok) {
      setError("Could not remove that task.");
      return;
    }
    load(week, { silent: true });
  }

  async function saveField(
    task: Task,
    field: "client" | "notes" | "hours" | "start_time",
    rawValue: string
  ) {
    if (field === "start_time") {
      const next = parseTimeInput(rawValue);
      if (rawValue.trim() && !next) {
        setError("Start time must be a time.");
        load(week, { silent: true });
        return;
      }
      if (next === (task.start_time || "")) return;
      setError("");
      const res = await fetch(`/api/forecast/${person}/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ startTime: next }),
      });
      if (!res.ok) setError("Could not save that start time.");
      load(week, { silent: true });
      return;
    }
    if (field === "hours") {
      const hours = Number(rawValue);
      if (!Number.isFinite(hours) || hours <= 0) {
        setError("Hours must be a positive number.");
        load(week);
        return;
      }
      if (hours === task.hours) return;
      setError("");
      const res = await fetch(`/api/forecast/${person}/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hours }),
      });
      if (!res.ok) setError("Could not save that task.");
      load(week, { silent: true });
      return;
    }
    if (field === "client" && !rawValue.trim()) {
      if (!isForecastMeeting(task)) {
        setError("A task needs a client.");
        load(week, { silent: true });
        return;
      }
    }
    if (rawValue === task[field]) return;
    setError("");
    const res = await fetch(`/api/forecast/${person}/${task.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ [field]: rawValue }),
    });
    if (!res.ok) setError("Could not save that task.");
    load(week, { silent: true });
  }

  async function toggleCompleted(task: Task) {
    const finishing = !task.completed;

    // Finishing a task it was timing means the timer's job is done. Banked first
    // so the hours it measured are on the row before anyone is asked about them.
    if (finishing && isRunning(task)) {
      await fetch(`/api/forecast/${person}/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ timer: "stop" }),
      });
    }

    const res = await fetch(`/api/forecast/${person}/${task.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ completed: finishing }),
    });
    if (!res.ok) {
      const failure = await res.json().catch(() => null);
      setError(failure?.error || "Could not update that task.");
      return;
    }
    // Unticking is a correction, not a finish, so it never asks.
    if (finishing) {
      setLogAskMode("complete");
      setLogDates((d) => ({ ...d, [task.id]: task.task_date }));
      setLogAsk(task.id);
    } else {
      setLogAsk(null);
    }
    // The forecast row saved either way, so a Basecamp sync failure is a notice
    // rather than an error that implies nothing happened.
    const json = await res.json().catch(() => null);
    if (json?.basecamp && !json.basecamp.synced) {
      setError(
        `Saved here, but the Basecamp todo didn't update${
          json.basecamp.error ? `: ${json.basecamp.error}` : "."
        }`
      );
    } else {
      setError("");
    }
    load(week, { silent: true });
  }

  /* ------------------------------------------------------ drag to reschedule */

  function onDragStart(e: React.DragEvent, task: { id: string }) {
    setDragId(task.id);
    e.dataTransfer.effectAllowed = "move";
    // Firefox won't start a drag without data set.
    e.dataTransfer.setData("text/plain", task.id);
  }

  // Dragging an existing row. grabOffsetMin is how far into the block the pointer
  // took hold of it, so dropping puts the block's start where it was picked up
  // from instead of shunting it later by however far down it was grabbed. It's 0
  // for a queue card, which has no position on the grid to grab by.
  function onTaskDragStart(
    e: React.DragEvent,
    task: { id: string; hours: number },
    grabOffsetMin = 0
  ) {
    onDragStart(e, task);
    setDrag({
      kind: "task",
      id: task.id,
      grabOffsetMin,
      durationMin: Math.round((task.hours || 0) * 60),
    });
  }

  // Dragging a Basecamp to-do that isn't on the forecast yet. It becomes a row
  // when it lands, taking the hours typed in the queue.
  function onTodoDragStart(e: React.DragEvent, todo: QueueTodo) {
    e.dataTransfer.effectAllowed = "copy";
    e.dataTransfer.setData("text/plain", todo.id);
    const hours = Number(queueHours);
    setDrag({
      kind: "todo",
      todo,
      durationMin: Math.round((Number.isFinite(hours) && hours > 0 ? hours : 1) * 60),
    });
  }

  function onDragEnd() {
    setDragId(null);
    setDropDay(null);
    setDrag(null);
  }

  function onDayDragOver(e: React.DragEvent, date: string) {
    if (!dragId && !drag) return;
    // Only preventDefault marks this as a valid drop target.
    e.preventDefault();
    e.dataTransfer.dropEffect = drag?.kind === "todo" ? "copy" : "move";
    if (dropDay !== date) setDropDay(date);
  }

  async function moveTask(id: string, date: string, startTime?: string | null) {
    const task = (data?.tasks || []).find((t) => t.id === id);
    if (!task) return;
    const nextTime =
      startTime === undefined ? task.start_time || "" : parseTimeInput(startTime ?? "");
    if (task.task_date === date && nextTime === (task.start_time || "")) return true;

    setData((d) =>
      d
        ? {
            ...d,
            tasks: d.tasks.map((t) =>
              t.id === id ? { ...t, task_date: date, start_time: nextTime } : t
            ),
          }
        : d
    );
    const body: { taskDate: string; startTime?: string } = { taskDate: date };
    if (startTime !== undefined) body.startTime = nextTime;
    const res = await fetch(`/api/forecast/${person}/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      setError("Could not move that task.");
      await load(week, { silent: true });
      return false;
    }
    setError("");
    await load(week, { silent: true });
    return true;
  }

  /**
   * Put `id` on `date`, either before `beforeId` or at the end of that day's
   * list. Same-day drops rearrange; a drop on another day also reschedules.
   */
  async function placeTask(id: string, date: string, beforeId: string | null) {
    const all = data?.tasks || [];
    const moving = all.find((t) => t.id === id);
    if (!moving) return;
    const destIds = all.filter((t) => t.task_date === date && t.id !== id).map((t) => t.id);
    let order: string[];
    if (beforeId && destIds.includes(beforeId)) {
      const i = destIds.indexOf(beforeId);
      order = [...destIds.slice(0, i), id, ...destIds.slice(i)];
    } else {
      order = [...destIds, id];
    }
    const sameDay = moving.task_date === date;
    const sameOrder =
      sameDay &&
      all
        .filter((t) => t.task_date === date)
        .map((t) => t.id)
        .join("\0") === order.join("\0");
    if (sameOrder) return;

    const rank = new Map(order.map((oid, i) => [oid, i]));
    setData((d) =>
      d
        ? {
            ...d,
            tasks: d.tasks
              .map((t) => {
                if (t.id === id) return { ...t, task_date: date, sort_order: rank.get(id) ?? 0 };
                const next = rank.get(t.id);
                return next === undefined ? t : { ...t, sort_order: next };
              })
              .sort(
                (a, b) =>
                  a.task_date.localeCompare(b.task_date) ||
                  a.sort_order - b.sort_order ||
                  a.start_time.localeCompare(b.start_time)
              ),
          }
        : d
    );

    const res = await fetch(`/api/forecast/${person}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ taskDate: date, order }),
    });
    if (!res.ok) {
      setError("Could not reorder that task.");
      load(week, { silent: true });
      return;
    }
    setError("");
    load(week, { silent: true });
  }

  // Turn a Basecamp to-do into a forecast row. `startTime` is empty when it was
  // queued rather than dropped on an hour, which leaves it in the sidebar.
  async function bookTodo(todo: QueueTodo, date: string, startTime: string) {
    const raw = Number(queueHours);
    const hours = Number.isFinite(raw) && raw > 0 ? raw : 1;
    setSaving(true);
    const res = await fetch(`/api/forecast/${person}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        taskDate: date,
        client: todo.clientName,
        notes: queueTodoNotes(todo),
        hours,
        ...queueTodoLinkage(todo),
        basecampProjectId: todo.projectId,
        startTime,
      }),
    });
    setSaving(false);
    if (!res.ok) {
      setError("Could not add that Basecamp to-do.");
      return;
    }
    setError("");
    load(week, { silent: true });
    // Booked work should leave the assigned list rather than sit there inviting a
    // second booking.
    void loadAssigned();
  }

  // Tasks view: complete a Basecamp assignment. If it already sits on this
  // week's forecast, reuse the row toggle so the log-time prompt still fires.
  async function completeAssignedTask(todo: QueueTodo, completed: boolean) {
    const linked = (data?.tasks || []).find((t) => {
      if (todo.kind === "step") return t.basecamp_step_id === todo.id;
      return t.basecamp_todo_id === todo.id && !t.basecamp_step_id;
    });
    if (linked) {
      if (Boolean(linked.completed) === completed) return;
      await toggleCompleted(linked);
      if (completed) void loadAssigned();
      return;
    }

    setTasksBusyId(todo.id);
    // Optimistic: drop a completed item from the list so the checkbox feels
    // instant. A failure puts it back via loadAssigned.
    if (completed) {
      setAssigned((a) => ({
        ...a,
        assignments: a.assignments.filter((x) => x.id !== todo.id),
      }));
    }
    const res = await fetch("/api/forecast/assignments/complete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        person,
        projectId: todo.projectId,
        id: todo.id,
        kind: todo.kind || "todo",
        completed,
      }),
    });
    setTasksBusyId(null);
    if (!res.ok) {
      const json = await res.json().catch(() => null);
      setError(json?.error || "Could not update that Basecamp task.");
      void loadAssigned();
      return;
    }
    setError("");
    void loadAssigned();
    load(week, { silent: true });
  }

  async function scheduleAssignedTask(todo: QueueTodo, date: string) {
    const existing = forecastTaskByRecording.get(todo.id);
    if (existing && existing.taskDate === date) return;

    setTasksSchedulingId(todo.id);
    if (existing) {
      setData((d) =>
        d
          ? {
              ...d,
              tasks: d.tasks.map((t) =>
                t.id === existing.id ? { ...t, task_date: date } : t
              ),
              bookings: (d.bookings || []).map((b) =>
                b.id === existing.id ? { ...b, taskDate: date } : b
              ),
            }
          : d
      );
      const res = await fetch(`/api/forecast/${person}/${existing.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ taskDate: date }),
      });
      setTasksSchedulingId(null);
      if (!res.ok) {
        setError("Could not move that task.");
        load(week, { silent: true });
        return;
      }
      setError("");
      load(week, { silent: true });
      return;
    }

    await bookTodo(todo, date, "");
    setTasksSchedulingId(null);
  }

  async function updateAssignedTask(
    todo: QueueTodo,
    patch: { dueOn?: string | null }
  ) {
    setTasksBusyId(todo.id);
    if (Object.prototype.hasOwnProperty.call(patch, "dueOn")) {
      setAssigned((a) => ({
        ...a,
        assignments: a.assignments.map((row) =>
          row.id === todo.id ? { ...row, dueOn: patch.dueOn ?? null } : row
        ),
      }));
    }
    const res = await fetch("/api/forecast/assignments", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        person,
        projectId: todo.projectId,
        id: todo.id,
        kind: todo.kind || "todo",
        title: todo.title,
        ...patch,
      }),
    });
    setTasksBusyId(null);
    if (!res.ok) {
      const json = await res.json().catch(() => null);
      setError(json?.error || "Could not update that Basecamp task.");
      void loadAssigned();
      return;
    }
    setError("");
    void loadAssigned();
  }

  async function createAssignedTask(input: {
    title: string;
    clientId: string;
    listId: string;
    dueOn: string | null;
  }): Promise<boolean> {
    const res = await fetch("/api/forecast/assignments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ person, ...input }),
    });
    if (!res.ok) {
      const json = await res.json().catch(() => null);
      setError(json?.error || "Could not create that to-do.");
      return false;
    }
    setError("");
    void loadAssigned();
    return true;
  }

  // One drop handler for the whole grid: move the row that was dragged, or book
  // the Basecamp to-do that was, depending on what's in flight.
  async function placeDrag(date: string, startTime: string) {
    const held = drag;
    setDrag(null);
    setDragId(null);
    setDropDay(null);
    if (!held) return;
    if (held.kind === "task") {
      await moveTask(held.id, date, startTime);
      return;
    }
    await bookTodo(held.todo, date, startTime);
  }

  // Dragging a block's bottom edge changes how long it runs for.
  async function resizeTask(task: { id: string; hours: number }, hours: number) {
    if (hours === task.hours) return;
    setData((d) =>
      d ? { ...d, tasks: d.tasks.map((t) => (t.id === task.id ? { ...t, hours } : t)) } : d
    );
    const res = await fetch(`/api/forecast/${person}/${task.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hours }),
    });
    if (!res.ok) setError("Could not change that task's length.");
    load(week, { silent: true });
  }

  // Resolved from live data so the panel reflects an edit the moment it saves,
  // and closes itself if the task goes away underneath it.
  const editingTask = useMemo(() => {
    if (!editing) return null;
    return (data?.tasks || []).find((t) => t.id === editing.id) || null;
  }, [editing, data]);

  // Looked up from the current data rather than captured at tick time, so the
  // figure offered reflects any timer that was just banked. Unlinked rows stay
  // in so the card can ask them to pick a todo instead of silently skipping.
  const logAskTask = useMemo(() => {
    if (!logAsk) return null;
    const task = (data?.tasks || []).find((t) => t.id === logAsk);
    if (!task) return null;
    if (logAskMode === "manual") return task;
    if (!shouldAskToLogOnComplete(task, nowMs)) return null;
    return task;
  }, [logAsk, logAskMode, data, nowMs]);

  const logAskLinked = Boolean(logAskTask && hasTimesheetDestination(logAskTask));
  const logAskTodos = logLinkClientId ? todosByClient[logLinkClientId] : undefined;
  const logAskNeedsCalendar = Boolean(
    logAskTask && (meetingNeedsCalendar(logAskTask) || logAskAsMeeting)
  );

  useEffect(() => {
    setLogLinkClientId("");
    setLogLinkTodoId("");
    setLogAskAsMeeting(false);
  }, [logAsk]);

  // Restored/typed rows often still have a client name. Pre-pick that project
  // and, if a todo title matches, offer it — never attach without a click.
  // Meetings only need the client; fetching todos would put the to-do picker
  // back in front of them.
  useEffect(() => {
    if (!logAskTask || logAskLinked || logLinkClientId || pickerClients.length === 0) {
      return;
    }
    const want = logAskTask.client.trim().toLowerCase();
    if (!want) return;
    const match = pickerClients.find((c) => c.name.trim().toLowerCase() === want);
    if (!match) return;
    setLogLinkClientId(match.id);
    if (!isForecastMeeting(logAskTask) && !logAskAsMeeting) void ensureTodos(match.id);
  }, [logAskTask, logAskLinked, logLinkClientId, logAskAsMeeting, pickerClients, ensureTodos]);

  useEffect(() => {
    if (
      !logAskTask ||
      logAskLinked ||
      isForecastMeeting(logAskTask) ||
      logAskAsMeeting ||
      logLinkTodoId ||
      !logAskTodos?.todos.length
    ) {
      return;
    }
    const want = logAskTask.notes.trim().toLowerCase();
    if (!want) return;
    const hit = logAskTodos.todos.find((t) => t.title.trim().toLowerCase() === want);
    if (hit) setLogLinkTodoId(hit.id);
  }, [logAskTask, logAskLinked, logAskAsMeeting, logLinkTodoId, logAskTodos]);

  function meetingClientPayload() {
    const hit = pickerClients.find((c) => c.id === logLinkClientId);
    if (!hit) return null;
    const projectId = pickerProjectId(hit.id) || logAskTodos?.projectId || "";
    return { clientId: hit.id, client: hit.name, projectId };
  }

  async function logTimeAndClose(task: Task) {
    // Left open on failure: the error explains itself above, and dismissing the
    // ask would quietly lose the hours somebody just typed.
    if (meetingNeedsCalendar(task) || logAskAsMeeting) {
      const meeting = meetingClientPayload();
      if (!meeting) {
        setError("Pick which client this meeting was for.");
        return;
      }
      if (await logTime(task, undefined, meeting)) setLogAsk(null);
      return;
    }
    let link: { todoId: string; projectId: string; stepId?: string } | undefined;
    if (!hasTimesheetDestination(task)) {
      const todo = (logAskTodos?.todos || []).find((t) => t.id === logLinkTodoId);
      const projectId = logAskTodos?.projectId || "";
      if (!todo || !projectId) {
        setError("Pick the Basecamp todo these hours belong to.");
        return;
      }
      const linkage = queueTodoLinkage({
        id: todo.id,
        kind: todo.kind === "step" ? "step" : "todo",
        parentId: todo.parentId,
      });
      if (!linkage.basecampTodoId) {
        setError("That subtask has no parent todo to log hours against.");
        return;
      }
      link = {
        todoId: linkage.basecampTodoId,
        projectId,
        stepId: linkage.basecampStepId || undefined,
      };
    }
    if (await logTime(task, link)) setLogAsk(null);
  }

  async function dismissLogAsk(task: Task | null) {
    if (task && (meetingNeedsCalendar(task) || logAskAsMeeting) && logLinkClientId) {
      const meeting = meetingClientPayload();
      if (meeting) {
        const res = await fetch(`/api/forecast/${person}/${task.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            createScheduleEntry: true,
            clientId: meeting.clientId,
            client: meeting.client,
            basecampProjectId: meeting.projectId,
          }),
        });
        if (!res.ok) {
          const json = await res.json().catch(() => null);
          setError(json?.error || "Could not add that meeting to Basecamp.");
          return;
        }
        load(week, { silent: true });
      }
    }
    setLogAsk(null);
  }

  function closeAdd() {
    setAddingFor(null);
    setAddAnchor(null);
  }

  async function pickQueueClient(clientId: string) {
    if (!clientId) {
      setQueueClientId("");
      return;
    }
    const resolved = await resolvePickerChoice(clientId);
    setQueueClientId(resolved.clientId);
    ensureTodos(resolved.clientId);
  }

  async function onDayDrop(e: React.DragEvent, date: string) {
    e.preventDefault();
    const held = drag;
    const id = dragId || e.dataTransfer.getData("text/plain");
    setDragId(null);
    setDropDay(null);
    setDrag(null);
    // A day column has no hour under the cursor, so a to-do dropped here is
    // booked to that day and stays in the queue until it's given a time.
    if (held?.kind === "todo") {
      await bookTodo(held.todo, date, "");
      return;
    }
    if (!id) return;
    await placeTask(id, date, null);
  }

  // Spread across the day containers in every view that accepts a drop.
  function dayDropProps(date: string) {
    return {
      "data-forecast-day": date,
      onDragOver: (e: React.DragEvent) => onDayDragOver(e, date),
      onDragLeave: (e: React.DragEvent) => {
        // Ignore the events fired while crossing child elements.
        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
        setDropDay((d) => (d === date ? null : d));
      },
      onDrop: (e: React.DragEvent) => onDayDrop(e, date),
    };
  }

  // Shared by the log pill and the finished-a-task prompt. See hoursToOffer.
  function logDefault(task: Task): string {
    return hoursToOffer(task, nowMs);
  }

  async function logTime(
    task: Task,
    link?: { todoId: string; projectId: string; stepId?: string },
    meeting?: { clientId: string; client: string; projectId?: string }
  ) {
    const raw = logDrafts[task.id] ?? logDefault(task);
    const hours = Number(raw);
    if (!Number.isFinite(hours) || hours <= 0) {
      setError("Enter how many hours to log to Basecamp.");
      return false;
    }
    const date = resolveLogTimeDate(logDates[task.id], task.task_date);
    if (!date) {
      setError("Pick the date these hours should land on.");
      return false;
    }
    setLogging(task.id);
    const body: Record<string, unknown> = { logTimeHours: hours, logTimeDate: date };
    if (link?.todoId && link.projectId) {
      body.basecampTodoId = link.todoId;
      body.basecampProjectId = link.projectId;
      if (link.stepId) body.basecampStepId = link.stepId;
    }
    if (meeting?.clientId) {
      body.createScheduleEntry = true;
      body.clientId = meeting.clientId;
      body.client = meeting.client;
      if (meeting.projectId) body.basecampProjectId = meeting.projectId;
    }
    const res = await fetch(`/api/forecast/${person}/${task.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    setLogging(null);
    if (!res.ok) {
      const json = await res.json().catch(() => null);
      setError(json?.error || "Could not log that time to Basecamp.");
      return false;
    }
    setError("");
    setLogDrafts((d) => {
      const next = { ...d };
      delete next[task.id];
      return next;
    });
    setLogDates((d) => {
      const next = { ...d };
      delete next[task.id];
      return next;
    });
    setLogExpanded((d) => ({ ...d, [task.id]: false }));
    load(week, { silent: true });
    return true;
  }

  /**
   * Start or stop timing a task.
   *
   * Several timers can run at once. A task with no slot on the calendar is placed
   * at the current hour when its timer starts, so the block that grows as you
   * work is somewhere you can see it.
   */
  async function toggleTimer(task: Task) {
    const stopping = isRunning(task);
    setTimerBusy(task.id);

    if (!stopping && !task.start_time && task.task_date === today) {
      const now = new Date();
      await fetch(`/api/forecast/${person}/${task.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          startTime: padTime(now.getHours(), Math.floor(now.getMinutes() / 15) * 15),
        }),
      });
    }

    const res = await fetch(`/api/forecast/${person}/${task.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ timer: stopping ? "stop" : "start" }),
    });
    setTimerBusy(null);
    if (!res.ok) {
      setError(stopping ? "Could not stop that timer." : "Could not start that timer.");
      return;
    }
    const json = await res.json().catch(() => null);
    if (json?.stopped) {
      const what = json.stopped.notes || json.stopped.client || "the oldest task";
      setError(`Too many timers already running. ${what} stopped and kept its time.`);
    } else {
      setError("");
    }
    setNowMs(Date.now());
    load(week, { silent: true });
    notifyForecastTimerChanged();
  }

  function TimerButton({ task, compact }: { task: Task; compact?: boolean }) {
    const live = isRunning(task);
    const seconds = trackedSeconds(task, nowMs);
    return (
      <button
        type="button"
        className={`fc-timer-btn ${compact ? "is-compact" : ""} ${live ? "is-running" : ""}`}
        disabled={timerBusy === task.id}
        onClick={(e) => {
          e.stopPropagation();
          void toggleTimer(task);
        }}
        onMouseDown={(e) => e.stopPropagation()}
        title={
          live
            ? "Stop the timer and keep the time"
            : seconds
              ? `${formatTracked(seconds, false)} tracked so far. Start again to add to it.`
              : "Start timing this task"
        }
      >
        <span className="fc-timer-icon" aria-hidden="true" />
        {live
          ? formatTracked(seconds, true)
          : compact
            ? "Start timer"
            : seconds
              ? formatTracked(seconds, false)
              : "Start task"}
      </button>
    );
  }

  /**
   * Inline "log some hours to Basecamp" control, sized to sit in a task row.
   *
   * Clicking the pill opens a small popup — same shape as Move — with hours,
   * the day Basecamp should record, and Log / Cancel. The date defaults to the
   * forecast row so a forgotten yesterday still logs as yesterday.
   *
   * Always on the row. Linked tasks log from that popup; unlinked tasks open
   * the same picker used on complete, because hours still have to name a todo
   * or a meeting's client. Never gated on the task being finished: work spans
   * days and time has to go in while it's fresh.
   */
  function LogTime({ task }: { task: Task }) {
    const linked = hasTimesheetDestination(task);
    const needsCalendar = meetingNeedsCalendar(task);
    const logged = Boolean(task.basecamp_time_entry_id);
    const open = Boolean(logExpanded[task.id]);
    const wrapRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
      if (!open) return;
      function onDown(e: MouseEvent) {
        if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
          setLogExpanded((d) => ({ ...d, [task.id]: false }));
        }
      }
      function onKey(e: KeyboardEvent) {
        if (e.key === "Escape") setLogExpanded((d) => ({ ...d, [task.id]: false }));
      }
      document.addEventListener("mousedown", onDown);
      document.addEventListener("keydown", onKey);
      return () => {
        document.removeEventListener("mousedown", onDown);
        document.removeEventListener("keydown", onKey);
      };
    }, [open, task.id]);

    function openLog() {
      setLogDates((d) => ({ ...d, [task.id]: d[task.id] || task.task_date }));
      setLogExpanded((d) => ({ ...d, [task.id]: true }));
    }

    if (!linked) {
      return (
        <button
          type="button"
          className="fc-log-pill"
          onClick={() => {
            setLogAskMode("manual");
            setLogDates((d) => ({ ...d, [task.id]: d[task.id] || task.task_date }));
            setLogAsk(task.id);
          }}
          onMouseDown={(e) => e.stopPropagation()}
          title={
            needsCalendar
              ? "This meeting is not on a Basecamp calendar yet. Pick a client, then log hours."
              : "This row is not linked to Basecamp yet. Pick a todo, then log hours."
          }
        >
          Log time
        </button>
      );
    }

    return (
      <div className="fc-move" ref={wrapRef}>
        <button
          type="button"
          className={`fc-log-pill ${logged ? "is-logged" : ""}`}
          aria-expanded={open}
          onClick={() => {
            if (open) setLogExpanded((d) => ({ ...d, [task.id]: false }));
            else openLog();
          }}
          onMouseDown={(e) => e.stopPropagation()}
          title={
            logged
              ? `${task.actual_hours}h on the Basecamp timesheet. Click to add more.`
              : "Log hours to the Basecamp timesheet"
          }
        >
          {logged ? `${task.actual_hours}h logged` : "Log time"}
        </button>
        {open ? (
          <div className="fc-move-menu fc-log-menu" role="dialog" aria-label="Log time to Basecamp">
            <label className="fc-move-date">
              <span>Hours</span>
              <input
                value={logDrafts[task.id] ?? logDefault(task)}
                onChange={(e) => setLogDrafts((d) => ({ ...d, [task.id]: e.target.value }))}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void logTime(task);
                }}
                type="number"
                min="0"
                step="0.25"
                aria-label="Hours to log to Basecamp"
                autoFocus
              />
            </label>
            <label className="fc-move-date">
              <span>Log as</span>
              <input
                type="date"
                value={logDates[task.id] || task.task_date}
                onChange={(e) => {
                  if (!e.target.value) return;
                  setLogDates((d) => ({ ...d, [task.id]: e.target.value }));
                }}
                aria-label="Date to log on the Basecamp timesheet"
              />
            </label>
            <div className="fc-log-menu-actions">
              <button
                type="button"
                className="fc-log-go"
                disabled={logging === task.id}
                onClick={() => void logTime(task)}
              >
                {logging === task.id ? "…" : "Log"}
              </button>
              <button
                type="button"
                className="linklike"
                onClick={() => setLogExpanded((d) => ({ ...d, [task.id]: false }))}
              >
                Cancel
              </button>
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  /**
   * "Everything assigned to me" for the List view.
   *
   * The calendar has this in its sidebar, where there is room for a standing
   * panel. List view has no sidebar, so it gets a collapsed strip at the top
   * that opens on demand. Items drag onto any day below — the day cards are
   * already drop targets and onDayDrop already knows how to book a to-do — or
   * take the button, which books to today.
   */
  function AssignedStrip() {
    const booked = bookedRecordingIds(data?.tasks || []);
    const open = assigned.assignments.filter((a) => !booked.has(a.id));
    const shown = assignedOpen ? open : open.slice(0, 0);

    return (
      <div className={`fc-assigned ${assignedOpen ? "is-open" : ""}`}>
        <button
          type="button"
          className="fc-assigned-head"
          aria-expanded={assignedOpen}
          onClick={() => setAssignedOpen((v) => !v)}
        >
          <span className="fc-assigned-caret" aria-hidden="true">
            {assignedOpen ? "▾" : "▸"}
          </span>
          <strong>Assigned to me</strong>
          {assigned.loading ? (
            <span className="muted">loading…</span>
          ) : (
            <span className="fc-assigned-count">{open.length}</span>
          )}
          <span className="muted fc-assigned-hint">
            {assignedOpen ? "Drag onto a day, or add to today" : "from Basecamp"}
          </span>
        </button>
        {assignedOpen ? (
          open.length === 0 ? (
            <p className="fc-assigned-empty">
              {assigned.reason === "person-not-connected"
                ? "Connect your own Basecamp account to see your work here."
                : assigned.reason === "not-connected"
                  ? "Basecamp isn't connected."
                  : assigned.reason === "none-assigned"
                    ? "Nothing is assigned to you in Basecamp right now."
                    : "Everything assigned to you is already on this week's forecast."}
            </p>
          ) : (
            <div className="fc-assigned-list">
              {sortQueueTodos(shown).map((a) => {
                const dueClass = !a.dueOn
                  ? ""
                  : a.dueOn < today
                    ? "is-late"
                    : a.dueOn === today
                      ? "is-today"
                      : "is-soon";
                const dueText = !a.dueOn
                  ? ""
                  : a.dueOn < today
                    ? "Overdue"
                    : a.dueOn === today
                      ? "Due today"
                      : `Due ${a.dueOn.slice(5)}`;
                return (
                  <div
                    key={a.id}
                    className="fc-assigned-item"
                    draggable
                    onDragStart={(e) => onTodoDragStart(e, a)}
                    onDragEnd={onDragEnd}
                    title="Drag onto a day below, or use Add"
                  >
                    <div className="fc-assigned-main">
                      <span className="fc-assigned-title">{a.title}</span>
                      <div className="fc-assigned-meta">
                        {a.kind === "step" ? (
                          <span className="fc-queue-tag">subtask</span>
                        ) : a.kind === "card" ? (
                          <span className="fc-queue-tag">card</span>
                        ) : null}
                        {a.clientName ? (
                          <span className="fc-assigned-where">{a.clientName}</span>
                        ) : null}
                      </div>
                    </div>
                    {dueText ? (
                      <span className={`fc-assigned-due ${dueClass}`}>{dueText}</span>
                    ) : null}
                    <button
                      type="button"
                      className="fc-assigned-add"
                      disabled={saving}
                      onClick={() => void bookTodo(a, queueDay, "")}
                    >
                      Add
                    </button>
                  </div>
                );
              })}
            </div>
          )
        ) : null}
      </div>
    );
  }

  /**
   * "Move" beside the log-time pill: where should this task go instead?
   *
   * Tomorrow and next week cover the common cases; Custom opens a date picker
   * for anything else. Every option keeps the task's start time.
   *
   * Open state lives on the page (`moveExpanded`), not here — a running timer
   * re-renders this page every second and remounts this nested component.
   */
  function MoveMenu({ task }: { task: Task }) {
    const open = Boolean(moveExpanded[task.id]);
    const wrapRef = useRef<HTMLDivElement>(null);
    const tomorrow = addDaysYmd(todayYmd(), 1);
    const nextWeek = addWeeks(task.task_date, 1);

    function close() {
      setMoveExpanded((d) => ({ ...d, [task.id]: false }));
    }

    useEffect(() => {
      if (!open) return;
      function onDown(e: MouseEvent) {
        if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
          setMoveExpanded((d) => ({ ...d, [task.id]: false }));
        }
      }
      function onKey(e: KeyboardEvent) {
        if (e.key === "Escape") setMoveExpanded((d) => ({ ...d, [task.id]: false }));
      }
      document.addEventListener("keydown", onKey);
      // Deferred a tick: the click that opened this is still travelling.
      const timer = setTimeout(() => document.addEventListener("mousedown", onDown), 0);
      return () => {
        document.removeEventListener("keydown", onKey);
        clearTimeout(timer);
        document.removeEventListener("mousedown", onDown);
      };
    }, [open, task.id]);

    return (
      <div className="fc-move" ref={wrapRef}>
        <button
          type="button"
          className="fc-move-btn"
          aria-expanded={open}
          title="Move this task to another day"
          onClick={() =>
            setMoveExpanded((d) => ({ ...d, [task.id]: !d[task.id] }))
          }
          onMouseDown={(e) => e.stopPropagation()}
        >
          Move
        </button>
        {open ? (
          <div className="fc-move-menu" role="group" aria-label="Move this task">
            <button
              type="button"
              onClick={() => {
                close();
                void moveTaskToDate(task, tomorrow);
              }}
            >
              Tomorrow
              <em>{tomorrow}</em>
            </button>
            <button
              type="button"
              onClick={() => {
                close();
                void rescheduleTask(task, 1);
              }}
            >
              Next week
              <em>{nextWeek}</em>
            </button>
            <label className="fc-move-date">
              <span>Custom</span>
              <input
                type="date"
                defaultValue={task.task_date}
                onChange={(e) => {
                  if (!e.target.value) return;
                  close();
                  void moveTaskToDate(task, e.target.value);
                }}
              />
            </label>
          </div>
        ) : null}
      </div>
    );
  }

  /**
   * Push a task out by a week, keeping its weekday and start time — a Tuesday
   * 10am task becomes next Tuesday at 10am.
   *
   * The row disappears from the week on screen the moment it saves, so this
   * always leaves an undo behind rather than trusting anyone to remember which
   * task they just moved.
   */
  async function rescheduleTask(task: Task, weeks: number) {
    const taskDate = addWeeks(task.task_date, weeks);
    const res = await fetch(`/api/forecast/${person}/${task.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ taskDate }),
    });
    if (!res.ok) {
      setError("Could not reschedule that task.");
      return;
    }
    setError("");
    setMoved({
      id: task.id,
      label: task.notes || task.client || "Task",
      from: task.task_date,
    });
    load(week, { silent: true });
  }

  // Same as rescheduleTask but to a date somebody picked, so it also leaves the
  // undo behind — an arbitrary date is even easier to lose a task to.
  async function moveTaskToDate(task: Task, taskDate: string) {
    if (taskDate === task.task_date) return;
    const res = await fetch(`/api/forecast/${person}/${task.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ taskDate }),
    });
    if (!res.ok) {
      setError("Could not move that task.");
      return;
    }
    setError("");
    setMoved({
      id: task.id,
      label: task.notes || task.client || "Task",
      from: task.task_date,
    });
    load(week, { silent: true });
  }

  // Fill this week from Basecamp. Standing blocks (leadership, MEG outreach,
  // campaign audits) are Michael's. Incomplete work can be moved so leadership
  // stays at 10:00 and to-dos land a weekday before they are due.
  async function planThisWeek() {
    setPlanning(true);
    setError("");
    setPlanNotice("");
    try {
      const res = await fetch(`/api/forecast/${person}/plan`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ week }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof json.error === "string" ? json.error : "Could not plan this week.");
        return;
      }
      const created = Number(json.created) || 0;
      const moved = Number(json.moved) || 0;
      const skipped = Number(json.skipped) || 0;
      const unplaced = Array.isArray(json.unplaced) ? json.unplaced.length : 0;
      const reason =
        json.assignmentsReason === "person-not-connected"
          ? " Connect Basecamp to pull in your to-dos."
          : json.assignmentsReason === "not-connected"
            ? " Basecamp isn't connected, so only the standing blocks were added."
            : json.assignmentsReason === "none-assigned"
              ? " Nothing is assigned to you in Basecamp right now."
              : "";
      const bits = [
        created ? `added ${created}` : "",
        moved ? `moved ${moved}` : "",
        skipped && !created && !moved ? "already in place" : "",
        unplaced ? `${unplaced} could not be placed` : "",
      ].filter(Boolean);
      setPlanNotice(
        bits.length
          ? `Planned this week: ${bits.join(", ")}.${reason}`
          : `Nothing new to add.${reason}`
      );
      await load(week, { silent: true });
      await loadAssigned();
    } catch {
      setError("Could not plan this week.");
    } finally {
      setPlanning(false);
    }
  }

  async function undoPlanThisWeek() {
    setUndoingPlan(true);
    setError("");
    try {
      const res = await fetch(`/api/forecast/${person}/plan/undo`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ week }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof json.error === "string" ? json.error : "Could not undo that plan.");
        return;
      }
      const deleted = Number(json.deleted) || 0;
      const restored = Number(json.restored) || 0;
      const bits = [
        deleted ? `removed ${deleted}` : "",
        restored ? `put ${restored} back` : "",
      ].filter(Boolean);
      setPlanNotice(bits.length ? `Undid the plan: ${bits.join(", ")}.` : "Undid the plan.");
      await load(week, { silent: true });
      await loadAssigned();
    } catch {
      setError("Could not undo that plan.");
    } finally {
      setUndoingPlan(false);
    }
  }

  async function undoMove() {
    if (!moved) return;
    const { id, from } = moved;
    setMoved(null);
    const res = await fetch(`/api/forecast/${person}/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ taskDate: from }),
    });
    if (!res.ok) setError("Could not move that task back.");
    load(week, { silent: true });
  }

  async function setColor(task: Task, color: TaskColor) {
    if (normalizeTaskColor(task.color) === color) return;
    setData((d) =>
      d ? { ...d, tasks: d.tasks.map((t) => (t.id === task.id ? { ...t, color } : t)) } : d
    );
    const res = await fetch(`/api/forecast/${person}/${task.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ color }),
    });
    if (!res.ok) setError("Could not change that task's colour.");
    load(week, { silent: true });
  }

  const planActions = useRef<((task: Task) => void) | null>(null);
  const taskFirst = look === "pages";

  // Not a nested component: those remount on every parent render (the running
  // timer ticks once a second) and wipe in-progress name edits.
  function listTaskRow(t: Task) {
    const isGoogleOverlay=Boolean(t.from_google);
    const clientField = (
      <input
        key={`${t.id}-client`}
        defaultValue={t.client}
        onBlur={(e) => saveField(t, "client", e.target.value)}
        placeholder="Client"
        className="client"
      />
    );
    const notesField = (
      <textarea
        key={`${t.id}-notes`}
        defaultValue={t.notes}
        onBlur={(e) => saveField(t, "notes", e.target.value)}
        onInput={(e) => fitTaskNotes(e.currentTarget)}
        ref={fitTaskNotes}
        placeholder="Task notes"
        className="notes"
        rows={1}
        title={
          isGoogleOverlay ? "Imported from Google Calendar" : isForecastMeeting(t)
            ? "Booked from a Basecamp meeting"
            : t.basecamp_todo_id
              ? "Linked to a Basecamp todo"
              : undefined
        }
      />
    );
    return (
      <div key={t.id} className="ops-task-block">
        <div
          className={`ops-list-row col-${normalizeTaskColor(t.color)} ${
            t.completed ? "is-done" : ""
          }`}
        >
          <div className="ops-list-lead">
            <input
              type="checkbox"
              checked={!!t.completed}
              onChange={() => toggleCompleted(t)}
              aria-label="Mark complete"
            />
            {!t.completed && t.importance==="high" && <span className="fp-flag" title="High priority" aria-label="High priority">⚑</span>}
            {taskFirst ? notesField : clientField}
          </div>
          {taskFirst ? clientField : notesField}
          <div className="row ops-hrs" style={{ gap: 2 }}>
            <input
              key={`${t.id}-hours`}
              defaultValue={t.hours}
              onBlur={(e) => saveField(t, "hours", e.target.value)}
              type="number"
              min="0"
              step="0.5"
              className="hrs"
            />
            <span className="muted">h</span>
          </div>
          <span className="ops-row-actions">
            <TimerButton task={t} />
            <LogTime task={t} />
            <ForecastSubtaskButton
              open={Boolean(addingSubtask[t.id])}
              onClick={() =>
                setAddingSubtask((d) => ({
                  ...d,
                  [t.id]: !d[t.id],
                }))
              }
            />
            <MoveMenu task={t} />
            <button type="button" className="fp-options" title="Priority, deadline, focus and duplicate" aria-label={"Task options for "+t.notes} onClick={()=>planActions.current?.(t)}>•••</button>
            <button
              className="ops-row-remove"
              aria-label="Remove task"
              title="Remove task"
              onClick={() => removeTask(t.id)}
            >
              ×
            </button>
          </span>
          <ForecastSubtasks
            person={person}
            taskId={t.id}
            subtasks={t.subtasks || []}
            adding={Boolean(addingSubtask[t.id])}
            onAddingChange={(open) =>
              setAddingSubtask((d) => ({ ...d, [t.id]: open }))
            }
            hideTrigger
            onChanged={() => load(week, { silent: true })}
            onNotice={setError}
          />
        </div>
      </div>
    );
  }

  const canSeeTeamBoard =
    forecastSubjects === "*" ||
    (Array.isArray(forecastSubjects) && forecastSubjects.length > 1);
  const switcherPeople =
    forecastSubjects === "*"
      ? []
      : Array.isArray(forecastSubjects)
        ? forecastSubjects
        : [];

  return (
    <div className="ops-scope">
      <div className="page-actions">
        {canSeeTeamBoard ? (
          <Link className="btn btn-ghost btn-sm" href="/admin/forecast">All forecasts</Link>
        ) : null}
      </div>

      <div className="ops-page" data-forecast-look={look}>
        <SilentBasecampClientMatch onLinked={refreshLinkedClients} />
        <div className="ops-page-head">
          <div>
            {canSeeTeamBoard ? (
              <Crumbs
                items={[
                  { href: "/admin/forecast", label: "Forecast" },
                  { label: data?.label || person },
                ]}
              />
            ) : null}
            <h1 className="ops-title">{data?.label || person}</h1>
            {switcherPeople.length > 1 ? (
              <div className="row" style={{ gap: 6, flexWrap: "wrap", marginTop: 8 }}>
                {switcherPeople.map((p) => (
                  <Link
                    key={p.slug}
                    href={`/admin/forecast/${p.slug}?week=${week}`}
                    className={`preview-device-btn ${p.slug === person ? "active" : ""}`}
                  >
                    {p.label}
                  </Link>
                ))}
              </div>
            ) : null}
            {view === "tasks" ? (
              <p className="ops-sub">
                Open Basecamp work. Tick it off, change the date, or plan it onto a week.
              </p>
            ) : null}
          </div>
          <div className="fc-page-toolbar">
            <div className="view-toggle">
              <button className={`view-toggle-btn ${view === "today" ? "is-on" : ""}`} onClick={() => setView("today")}>
                Today
              </button>
              <button className={`view-toggle-btn ${view === "list" ? "is-on" : ""}`} onClick={() => setView("list")}>
                List
              </button>
              <button className={`view-toggle-btn ${view === "calendar" ? "is-on" : ""}`} onClick={() => setView("calendar")}>
                Calendar
              </button>
              <button className={`view-toggle-btn ${view === "tasks" ? "is-on" : ""}`} onClick={() => setView("tasks")}>
                Tasks
                {!assigned.loading && assigned.assignments.length > 0 ? (
                  <span className="fc-tasks-tab-count">{assigned.assignments.length}</span>
                ) : null}
              </button>
            </div>
            {view === "calendar" && !loading && progress.total > 0 ? (
              <span className="fc-mini-gauges">
                <span className={`fc-mini-gauge ${gauge.over ? "is-over" : ""}`}>
                  <b>{Math.round(gauge.totalHours * 10) / 10}</b>
                  <span>/ {gauge.capacity}h</span>
                  <i>
                    <em style={{ width: `${gauge.donePct}%` }} />
                    <u style={{ width: `${gauge.openPct}%` }} />
                  </i>
                  <span>
                    {progress.done}/{progress.total}
                  </span>
                </span>
                <span
                  className={`fc-mini-gauge ${
                    gauge.loggedShort ? "is-short" : gauge.loggedCaught ? "is-caught" : ""
                  }`}
                  title={
                    gauge.loggedShort
                      ? `${Math.round(gauge.loggedHours * 10) / 10}h on the Basecamp timesheet this week, ${Math.round((gauge.totalHours - gauge.loggedHours) * 10) / 10}h short of planned`
                      : `${Math.round(gauge.loggedHours * 10) / 10}h logged to Basecamp this week`
                  }
                  aria-label={`${Math.round(gauge.loggedHours * 10) / 10} of ${Math.round(gauge.totalHours * 10) / 10} hours logged to Basecamp`}
                >
                  <b>{Math.round(gauge.loggedHours * 10) / 10}</b>
                  <span>logged</span>
                  <i>
                    <em style={{ width: `${gauge.loggedPct}%` }} />
                  </i>
                  <span>/ {Math.round(gauge.totalHours * 10) / 10}h</span>
                </span>
              </span>
            ) : null}
            <div className="ops-weeknav">
              <button onClick={() => setWeek((w) => addWeeks(w, -1))} aria-label="Previous week">‹</button>
              <strong>{weekLabel(week)}</strong>
              <button onClick={() => setWeek((w) => addWeeks(w, 1))} aria-label="Next week">›</button>
              {!isCurrentWeek(week) ? (
                <button
                  style={{ width: "auto", padding: "0 10px", fontSize: 12, fontWeight: 600 }}
                  onClick={() => setWeek(currentWeek())}
                >
                  This week
                </button>
              ) : null}
            </div>
            <label className="fc-look-switch">
              <select
                value={look}
                aria-label="Layout"
                onChange={(e) => setLook(e.target.value as ForecastLook)}
              >
                {FORECAST_LOOKS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="fc-look-tools">

            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => void planThisWeek()}
              disabled={planning || undoingPlan || loading}
              title="Fill this week from Basecamp. Incomplete work may move so leadership stays at 10:00 Mon/Wed/Fri and to-dos land a day before they are due."
            >
              {planning ? "Planning…" : "Plan this week"}
            </button>
            {data?.canUndoPlan ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => void undoPlanThisWeek()}
                disabled={planning || undoingPlan || loading}
                title="Remove what Plan this week just added and put moved tasks back."
              >
                {undoingPlan ? "Undoing…" : "Undo plan"}
              </button>
            ) : null}
            {data?.google?.canConnect && data.google.configured && !data.google.connected && <a className="btn btn-ghost btn-sm" href="/api/google/me/connect?next=forecast">Connect Google Calendar</a>}
            {data?.google?.connected && data.google.lastSuccess && <small>Calendar synced {new Date(data.google.lastSuccess).toLocaleString()}</small>}
            {data?.google?.connected && data.google.error && <small role="alert">Calendar delayed. Check your connection.</small>}
            {data?.google?.connected ? (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => void resyncGoogle()}
                disabled={syncingGoogle || loading}
                title="Pull this week's meetings from Google Calendar again."
              >
                {syncingGoogle ? "Resyncing…" : "Refresh Google Calendar"}
              </button>
            ) : null}
            {/* Both syncs live in the queue sidebar on the calendar, next to the
                pickers they actually feed, rather than up here in the chrome. */}
            {view === "calendar" ? null : (
              <>
                <button
                  className="btn btn-ghost btn-sm"
                  onClick={syncProjects}
                  disabled={syncingProjects}
                  title="Reload every Basecamp project. Clients whose names match are linked. A project with no client stays pickable."
                >
                  {syncingProjects ? "Refreshing…" : "Refresh projects"}
                </button>
                {canLinkAll ? (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => void linkAllProjects()}
                    disabled={linkingAll}
                    title="Link every active Basecamp project to a client. A confident name match fills a blank link. Otherwise a forecasting client is created. An existing link is left as it is."
                  >
                    {linkingAll ? "Linking…" : "Link all projects"}
                  </button>
                ) : null}
              </>
            )}
            {view === "calendar" || view === "tasks" ? null : (
              <button
                className="btn btn-ghost btn-sm"
                onClick={syncMeetings}
                disabled={syncingEvents}
                title="Re-read every project's schedule from Basecamp, so today's meetings show up in the picker."
              >
                {syncingEvents ? "Syncing…" : "Sync meetings"}
              </button>
            )}
            </div>
          </div>
        </div>

        {!loading && data ? (
          <section className="fp-hours" aria-label="Tracked hours">
            <TrackedWeekBar
              loggedHours={gauge.loggedHours}
              capacity={gauge.capacity}
              pct={gauge.trackedPct}
              weekText={weekLabel(week)}
              internalHours={(data.syncTrackedHours || 0) > 0 ? data.syncInternalHours || 0 : 0}
            />
            <TrackedDayBars
              today={today}
              days={days}
              loggedByDate={data.loggedByDate || {}}
              syncByDate={data.syncByDate || {}}
            />
          </section>
        ) : null}

        {error ? <p className="error" style={{ marginBottom: 16 }}>{error}</p> : null}
        {projectsNote ? (
          <p className="muted" style={{ marginBottom: 16 }}>{projectsNote}</p>
        ) : null}
        {linkAllNote ? (
          <p className="muted" style={{ marginBottom: 16 }}>{linkAllNote}</p>
        ) : null}

        {planNotice ? (
          <p className="fc-moved">
            <span>{planNotice}</span>
            {data?.canUndoPlan ? (
              <button type="button" className="linklike" onClick={() => void undoPlanThisWeek()}>
                Undo
              </button>
            ) : null}
            <button
              type="button"
              className="fc-moved-x"
              aria-label="Dismiss"
              onClick={() => setPlanNotice("")}
            >
              ×
            </button>
          </p>
        ) : null}

        {moved ? (
          <p className="fc-moved">
            <span>
              Moved <strong>{moved.label}</strong>.
            </span>
            <button type="button" className="linklike" onClick={() => void undoMove()}>
              Undo
            </button>
            <button
              type="button"
              className="fc-moved-x"
              aria-label="Dismiss"
              onClick={() => setMoved(null)}
            >
              ×
            </button>
          </p>
        ) : null}

        {!loading &&
        (progress.total > 0 || (data?.syncForecastHours || 0) > 0) &&
        view !== "calendar" &&
        view !== "tasks" ? (
          <div
            className={`fc-gauge ${gauge.over ? "is-over" : ""} ${gauge.clear ? "is-clear" : ""}`}
          >
            <div className="fc-gauge-figure">
              <b>{Math.round(gauge.totalHours * 10) / 10}</b>
              <span>/ {gauge.capacity} hrs</span>
            </div>
            <div
              className={`fc-gauge-figure fc-gauge-logged ${
                gauge.loggedShort ? "is-short" : gauge.loggedCaught ? "is-caught" : ""
              }`}
              title={
                gauge.loggedShort
                  ? `${Math.round(gauge.loggedHours * 10) / 10}h on the Basecamp timesheet this week, ${Math.round((gauge.totalHours - gauge.loggedHours) * 10) / 10}h short of planned`
                  : `${Math.round(gauge.loggedHours * 10) / 10}h logged to Basecamp this week`
              }
            >
              <b>{Math.round(gauge.loggedHours * 10) / 10}</b>
              <span>
                {gauge.loggedShort
                  ? `logged / ${Math.round(gauge.totalHours * 10) / 10}h`
                  : "logged"}
              </span>
            </div>
            <div className="fc-gauge-main">
              <div
                className="fc-gauge-track"
                role="img"
                aria-label={`${gauge.totalHours} of ${gauge.capacity} hours planned, ${gauge.doneHours} done, ${gauge.loggedHours} logged to Basecamp`}
              >
                <div className="fc-gauge-done" style={{ width: `${gauge.donePct}%` }} />
                <div className="fc-gauge-planned" style={{ width: `${gauge.openPct}%` }} />
              </div>
              <div className="fc-gauge-legend">
                <span>
                  <i style={{ background: "var(--success)" }} />
                  {Math.round(gauge.doneHours * 10) / 10}h done
                </span>
                <span>
                  <i style={{ background: gauge.over ? "var(--danger)" : "var(--accent)" }} />
                  {Math.round(gauge.openHours * 10) / 10}h to go
                </span>
                <span className={gauge.loggedShort ? "is-short" : ""}>
                  <i
                    style={{
                      background: gauge.loggedShort
                        ? "var(--warning)"
                        : gauge.loggedCaught
                          ? "var(--success)"
                          : "var(--text-muted)",
                    }}
                  />
                  {Math.round(gauge.loggedHours * 10) / 10}h logged
                </span>
                <span>
                  {progress.done} of {progress.total} tasks
                </span>
                {(data?.syncInternalHours || 0) > 0 && !(data?.syncTrackedHours || 0) ? (
                  <span>{data?.syncInternalHours}h Internal</span>
                ) : null}
              </div>
            </div>
            <div className="fc-gauge-note">
              {gauge.clear
                ? "Week is clear"
                : gauge.over
                  ? `${Math.round((gauge.totalHours - gauge.capacity) * 10) / 10}h over capacity`
                  : `${gauge.pct}% allocated`}
            </div>
          </div>
        ) : null}

            {data && data.person===person && data.week===week && <Planner<Task> actions={planActions} isToday={view==="today"} key={person+week} person={person} week={week} today={today}
            tasks={data.tasks} now={nowMs} sync={data.syncItems||[]} logs={data.clientLogs||[]} clients={pickerClients}
            own={data.ownForecast} canEmail={data.canPlanEmail} refresh={async w=>{if(w===week)await load(w,{silent:true});else setWeek(w)}}
            move={async (id,date)=>{if(!await moveTask(id,date)) throw new Error("Could not move that task.")}} timer={toggleTimer} complete={toggleCompleted}
            log={task=>{setLogAskMode("manual");setLogDates(d=>({...d,[task.id]:task.task_date}));setLogAsk(task.id)}}
/>}
        {loading ? (
          <p className="muted">Loading...</p>
        ) : view === "today" ? (
          (() => {
            const tasks = tasksByDay.get(today) || [];
            const synced = syncItemsByDay.get(today) || [];
            const inWeek = days.includes(today);
            const dayHours =
              tasks.reduce((sum, t) => sum + t.hours, 0) +
              synced.reduce((sum, item) => sum + item.hours, 0);
            const daySync = data?.syncByDate?.[today]?.hours || 0;
            const dayLogged = dayBarHours(data?.loggedByDate?.[today] || 0, daySync);
            const dayLoggedShort = dayHours > 0 && dayLogged < dayHours;
            const doneToday = tasks.filter((t) => t.completed).length;
            const draft = draftFor(today);
            if (!inWeek) {
              return (
                <div className="ops-list-day">
                  <p className="fc-day-empty">
                    Today isn&apos;t in the week you&apos;re viewing. Jump back to{" "}
                    <button className="linklike" onClick={() => setWeek(currentWeek())}>this week</button>{" "}
                    to plan your day.
                  </p>
                </div>
              );
            }
            return (
              <div
                className={`fc-today ${dropDay === today ? "is-drop-target" : ""}`}
                {...dayDropProps(today)}
              >
                <div className="fc-today-head">
                  <div>
                    <div className="fc-today-day">{dayName(today)}</div>
                    <div className="fc-today-date muted">{dayShortDate(today)}</div>
                  </div>
                  <div className="fc-today-stat">
                    <span className="fc-today-chip">
                      <strong>{doneToday}/{tasks.length}</strong> done
                    </span>
                    <span className="fc-today-chip">
                      <strong>{dayHours || 0}h</strong> planned
                    </span>
                    <span
                      className={`fc-today-chip ${
                        dayLoggedShort
                          ? "is-short"
                          : dayLogged > 0
                            ? "is-ok"
                            : ""
                      }`}
                      title={
                        daySync > 0
                          ? `${Math.round(dayLogged * 10) / 10}h tracked today, including ${Math.round(daySync * 10) / 10}h synced from SEO Ops`
                          : dayLoggedShort
                            ? `${Math.round(dayLogged * 10) / 10}h on the Basecamp timesheet today, ${Math.round((dayHours - dayLogged) * 10) / 10}h short of today's plan`
                            : `${Math.round(dayLogged * 10) / 10}h logged to Basecamp today`
                      }
                    >
                      <strong>{Math.round(dayLogged * 10) / 10}h</strong> logged
                    </span>
                  </div>
                </div>

                {tasks.length === 0 && synced.length === 0 ? (
                  <p className="fc-day-empty">
                    {dragId
                      ? "Drop here to move it to today."
                      : "Nothing planned for today yet. Add your first task below."}
                  </p>
                ) : (
                  <div className="ops-list-stack">
                    <ListColumnHeaders look={look} />
                    {tasks.map((t) => listTaskRow(t))}
                    <SyncedForecastRows items={synced} taskFirst={taskFirst} />
                  </div>
                )}

                <CollapsedAdd>
                  <AddTaskForm
                    person={person}
                    draft={draft}
                    patch={(p) => setDraft(today, p)}
                    clients={pickerClients}
                    todoState={todosByClient[draft.clientId]}
                    eventState={eventsByDate[today]}
                    onPickClient={(id) => pickClient(today, id)}
                    onPickMode={(m) => pickMode(today, m)}
                    onAdd={() => addTask(today)}
                    layout="row"
                    busy={saving}
                  />
                </CollapsedAdd>
              </div>
            );
          })()
        ) : view === "calendar" ? (
          <div className="fc-planner">
            <ForecastQueue
              tasks={data?.tasks || []}
              today={today}
              clients={pickerClients}
              clientId={queueClientId}
              source={todosByClient[queueClientId]}
              assigned={assigned}
              hoursDraft={queueHours}
              onPickClient={pickQueueClient}
              onHoursDraft={setQueueHours}
              onSyncProjects={syncProjects}
              onSyncMeetings={syncMeetings}
              onLinkAll={canLinkAll ? () => void linkAllProjects() : undefined}
              linkingAll={linkingAll}
              syncing={syncingProjects}
              syncingMeetings={syncingEvents}
              drag={drag}
              onTaskDragStart={(e, t) => onTaskDragStart(e, t)}
              onTodoDragStart={onTodoDragStart}
              onDragEnd={onDragEnd}
              onToggle={(t) => {
                const task = (data?.tasks || []).find((x) => x.id === t.id);
                if (task) void toggleCompleted(task);
              }}
              onRemove={removeTask}
              onQueueTodo={(todo) => void bookTodo(todo, queueDay, "")}
              onToggleTimer={(t) => {
                const task = (data?.tasks || []).find((x) => x.id === t.id);
                if (task) void toggleTimer(task);
              }}
              timerBusyId={timerBusy}
              nowMs={nowMs}
              dayLabel={(ymd) => `${dayName(ymd).slice(0, 3)} ${dayShortDate(ymd)}`}
              busy={saving}
            />
            <div className="fc-planner-main">
            <ForecastCalendar
              days={days}
              today={today}
              tasksByDay={tasksByDay}
              capacityPerDay={Math.round(((data?.capacity || 40) / days.length) * 10) / 10}
              dayName={dayName}
              dayShortDate={dayShortDate}
              drag={drag}
              dropDay={dropDay}
              onToggle={(t) => {
                const task = (data?.tasks || []).find((x) => x.id === t.id);
                if (task) void toggleCompleted(task);
              }}
              onRemove={removeTask}
              onSlotClick={(date, startTime, at) => {
                setEditing(null);
                setAddingFor(date);
                setDraft(date, { startTime });
                setAddAnchor(at);
              }}
              onDropAt={(date, startTime) => void placeDrag(date, startTime)}
              onDragOverDay={onDayDragOver}
              onDragLeaveDay={(e, date) => {
                if (e.currentTarget.contains(e.relatedTarget as Node)) return;
                setDropDay((d) => (d === date ? null : d));
              }}
              onTaskDragStart={onTaskDragStart}
              onDragEnd={onDragEnd}
              onResize={(t, hours) => void resizeTask(t, hours)}
              onOpenEditor={(t, at) => {
                closeAdd();
                setEditing({ id: t.id, at });
              }}
              onToggleTimer={(t) => {
                const task = (data?.tasks || []).find((x) => x.id === t.id);
                if (task) void toggleTimer(task);
              }}
              timerBusyId={timerBusy}
              nowMs={nowMs}
              syncItemsByDay={syncItemsByDay}
            />
            {editingTask ? (
              <SlotPopover
                anchor={editing!.at}
                onClose={() => setEditing(null)}
                title={editingTask.client || "Task"}
              >
                <div className="fc-edit">
                  <label className="fc-edit-field">
                    <span>Title</span>
                    <input
                      key={`${editingTask.id}-title`}
                      defaultValue={editingTask.notes}
                      onBlur={(e) => saveField(editingTask, "notes", e.target.value)}
                      placeholder="What is this task"
                      autoFocus
                    />
                  </label>
                  <label className="fc-edit-field">
                    <span>Client</span>
                    <input
                      key={`${editingTask.id}-client`}
                      defaultValue={editingTask.client}
                      onBlur={(e) => saveField(editingTask, "client", e.target.value)}
                    />
                  </label>
                  <div className="fc-edit-row">
                    <label className="fc-edit-field">
                      <span>Starts</span>
                      <input
                        type="time"
                        key={`${editingTask.id}-start-${editingTask.start_time}`}
                        defaultValue={editingTask.start_time || ""}
                        onBlur={(e) => saveField(editingTask, "start_time", e.target.value)}
                      />
                    </label>
                    <label className="fc-edit-field">
                      <span>Length</span>
                      <span className="fc-edit-hours">
                        <input
                          type="number"
                          min="0.25"
                          step="0.25"
                          key={`${editingTask.id}-hours-${editingTask.hours}`}
                          defaultValue={editingTask.hours}
                          onBlur={(e) => saveField(editingTask, "hours", e.target.value)}
                        />
                        <em>hrs</em>
                      </span>
                    </label>
                  </div>
                  <div className="fc-edit-field">
                    <span>Colour</span>
                    <ColorPicker
                      value={editingTask.color}
                      onChange={(c) => void setColor(editingTask, c)}
                    />
                  </div>
                  <div className="fc-edit-field">
                    <span>Subtasks</span>
                    <ForecastSubtasks
                      person={person}
                      taskId={editingTask.id}
                      subtasks={editingTask.subtasks || []}
                      onChanged={() => load(week, { silent: true })}
                      onNotice={setError}
                    />
                  </div>
                  <div className="fc-edit-foot">
                    <button
                      type="button"
                      className="linklike fc-edit-remove"
                      onClick={() => {
                        setEditing(null);
                        void removeTask(editingTask.id);
                      }}
                    >
                      Remove task
                    </button>
                    <div className="fc-edit-foot-actions">
                      <TimerButton task={editingTask} compact />
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => setEditing(null)}
                      >
                        Done
                      </button>
                    </div>
                  </div>
                </div>
              </SlotPopover>
            ) : null}
            {addingFor && addAnchor ? (
              <SlotPopover
                anchor={addAnchor}
                onClose={closeAdd}
                title={`${dayName(addingFor)} · ${
                  draftFor(addingFor).startTime
                    ? formatTimeLabel(draftFor(addingFor).startTime)
                    : "no start time"
                }`}
              >
                <AddTaskForm
                  person={person}
                  draft={draftFor(addingFor)}
                  patch={(p) => setDraft(addingFor, p)}
                  clients={pickerClients}
                  todoState={todosByClient[draftFor(addingFor).clientId]}
                  eventState={eventsByDate[addingFor]}
                  onPickClient={(id) => pickClient(addingFor, id)}
                  onPickMode={(m) => pickMode(addingFor, m)}
                  onAdd={() => addTask(addingFor)}
                  onCancel={closeAdd}
                  layout="stack"
                  autoFocus
                  busy={saving}
                />
              </SlotPopover>
            ) : null}
            </div>
          </div>
        ) : view === "tasks" ? (
          <ForecastTasksPanel
            person={person}
            assigned={assigned}
            today={today}
            clients={pickerClients}
            bookedIds={new Set(forecastTaskByRecording.keys())}
            forecastTaskByRecording={forecastTaskByRecording}
            busyId={tasksBusyId}
            schedulingId={tasksSchedulingId}
            onComplete={(todo, completed) => void completeAssignedTask(todo, completed)}
            onSchedule={(todo, date) => void scheduleAssignedTask(todo, date)}
            onUpdate={(todo, patch) => void updateAssignedTask(todo, patch)}
            onCreate={(input) => createAssignedTask(input)}
            onRefresh={() => void loadAssigned()}
            syncItems={data?.syncItems || []}
          />
        ) : (
          <div className="fc-list">
            <AssignedStrip />
            {days.map((date) => {
              const tasks = tasksByDay.get(date) || [];
              const synced = syncItemsByDay.get(date) || [];
              // Checked rows stay in the total. Forecasted means the plan for
              // the day, and ticking a task off does not take those hours back.
              // Client work and internal projects are the same task list; synced
              // rows render in this day, so their hours count too.
              const forecasted = sumForecastedHours([
                ...tasks.map((t) => t.hours),
                ...synced.map((item) => item.hours),
              ]);
              const doneCount = tasks.filter((t) => t.completed).length;
              const draft = draftFor(date);
              return (
                <section
                  key={date}
                  className={`ops-list-day ${date === today ? "is-today" : ""} ${
                    dropDay === date ? "is-drop-target" : ""
                  }`}
                  {...dayDropProps(date)}
                >
                  <header className="ops-list-day-head">
                    <h2 className="ops-list-day-title">
                      {dayName(date)}
                      <span className="ops-list-day-date">
                        {dayShortDate(date)}
                        <span className="ops-list-day-forecast">
                          {" · "}
                          {formatForecastedHours(forecasted)} forecasted
                        </span>
                      </span>
                    </h2>
                    <div className="ops-list-day-meta">
                      {tasks.length > 0 ? (
                        <span className="ops-list-day-chip">
                          {doneCount}/{tasks.length} done
                        </span>
                      ) : null}
                    </div>
                  </header>

                  {tasks.length === 0 && synced.length === 0 ? (
                    <p className="fc-day-empty">
                      {dragId
                        ? "Drop here to move it to this day."
                        : "Nothing planned yet."}
                    </p>
                  ) : (
                    <div className="ops-list-stack">
                      <ListColumnHeaders look={look} />
                      {tasks.map((t) => listTaskRow(t))}
                      <SyncedForecastRows items={synced} taskFirst={taskFirst} />
                    </div>
                  )}

                  <CollapsedAdd>
                    <AddTaskForm
                      person={person}
                      draft={draft}
                      patch={(p) => setDraft(date, p)}
                      clients={pickerClients}
                      todoState={todosByClient[draft.clientId]}
                      eventState={eventsByDate[date]}
                      onPickClient={(id) => pickClient(date, id)}
                      onPickMode={(m) => pickMode(date, m)}
                      onAdd={() => addTask(date)}
                      layout="row"
                      busy={saving}
                    />
                  </CollapsedAdd>
                </section>
              );
            })}
          </div>
        )}

        {data ? (
          <details className="fc-week-notes">
            <summary>
              Notes for this week
              {noteSaving ? " · saving…" : ""}
            </summary>
            <textarea
              value={noteDraft}
              placeholder="Anything worth flagging for the week — PTO, a heads up on a client, blockers, whatever's useful."
              onChange={(e) => setNoteDraft(e.target.value)}
              onBlur={saveNote}
              rows={3}
            />
          </details>
        ) : null}

        {/* Week total lives in the capacity gauge at the top of the page now. */}
      </div>

      {/* Opened from ticking a task off, or from Log time on an unlinked row.
          Linked rows hide the complete-ask once nothing is outstanding; unlinked
          rows still get a card so a restored/typed task cannot silently skip.
          Typed meetings ask which client, then go on that Basecamp calendar. */}
      {logAskTask ? (
        <div
          className={`fc-log-ask ${logAskLinked ? "" : "is-unlinked"}`}
          role="dialog"
          aria-label={
            logAskNeedsCalendar
              ? "Which client was this meeting for?"
              : "Log time for this task"
          }
        >
          <div className="fc-log-ask-head">
            <strong>
              {logAskMode === "complete"
                ? logAskNeedsCalendar
                  ? "Finished — which client was this for?"
                  : "Finished — log the time?"
                : "Log time"}
            </strong>
            <button
              type="button"
              aria-label="Not now"
              title="Not now"
              onClick={() => void dismissLogAsk(logAskTask)}
            >
              ×
            </button>
          </div>
          <p className="fc-log-ask-what">
            {logAskTask.notes || logAskTask.client || "Task"}
            {logAskTask.notes && logAskTask.client ? (
              <span> · {logAskTask.client}</span>
            ) : null}
          </p>
          {logAskLinked ? null : logAskNeedsCalendar ? (
            <div className="fc-log-ask-link">
              <p className="fc-log-ask-note">
                Pick which client this meeting was for. We&apos;ll add it to that
                Basecamp calendar and log hours against the meeting, not a to-do.
              </p>
              <ClientCombobox
                clients={pickerClients}
                value={logLinkClientId}
                onPick={(clientId) => {
                  void resolvePickerChoice(clientId).then((resolved) => {
                    setLogLinkClientId(resolved.clientId);
                    setLogLinkTodoId("");
                    if (!isForecastMeeting(logAskTask) && !logAskAsMeeting) {
                      ensureTodos(resolved.clientId);
                    }
                  });
                }}
                autoFocus
                placeholder="Which client was this for?"
              />
              {logLinkClientId ? null : (
                <p className="fc-log-ask-note">Pick the client or project first.</p>
              )}
            </div>
          ) : (
            <div className="fc-log-ask-link">
              <p className="fc-log-ask-note">
                This task is not linked to a Basecamp todo, so hours have
                nowhere to land. Pick the todo it belongs to. We will not invent
                one.
              </p>
              <ClientCombobox
                clients={pickerClients}
                value={logLinkClientId}
                onPick={(clientId) => {
                  void resolvePickerChoice(clientId).then((resolved) => {
                    setLogLinkClientId(resolved.clientId);
                    setLogLinkTodoId("");
                    void ensureTodos(resolved.clientId);
                  });
                }}
              />
              {logLinkClientId ? (
                logAskTodos?.loading ? (
                  <p className="fc-log-ask-note">Loading todos…</p>
                ) : (logAskTodos?.todos.length || 0) > 0 ? (
                  <TodoPicker
                    todos={logAskTodos!.todos}
                    selectedIds={logLinkTodoId ? [logLinkTodoId] : []}
                    onChange={(ids) => setLogLinkTodoId(ids[ids.length - 1] || "")}
                  />
                ) : (
                  <p className="fc-log-ask-note">
                    {logAskTodos?.reason === "person-not-connected"
                      ? "Connect your Basecamp account to pick a todo."
                      : "No open todos on that project."}
                  </p>
                )
              ) : (
                <p className="fc-log-ask-note">Pick the client or project first.</p>
              )}
              <button
                type="button"
                className="linklike"
                onClick={() => {
                  setLogAskAsMeeting(true);
                  setLogLinkTodoId("");
                }}
              >
                This was a meeting
              </button>
            </div>
          )}
          <label className="fc-log-ask-date">
            <span>Log as</span>
            <input
              type="date"
              value={logDates[logAskTask.id] || logAskTask.task_date}
              onChange={(e) => {
                if (!e.target.value) return;
                setLogDates((d) => ({ ...d, [logAskTask.id]: e.target.value }));
              }}
              aria-label="Date to log on the Basecamp timesheet"
            />
          </label>
          <div className="fc-log-ask-row">
            <input
              value={logDrafts[logAskTask.id] ?? logDefault(logAskTask)}
              onChange={(e) =>
                setLogDrafts((d) => ({ ...d, [logAskTask.id]: e.target.value }))
              }
              onKeyDown={(e) => {
                if (e.key === "Enter") void logTimeAndClose(logAskTask);
                if (e.key === "Escape") void dismissLogAsk(logAskTask);
              }}
              type="number"
              min="0"
              step="0.25"
              aria-label="Hours to log to Basecamp"
              autoFocus={logAskLinked}
            />
            <span className="muted">hrs</span>
            <button
              type="button"
              className="fc-log-ask-go"
              disabled={
                logging === logAskTask.id ||
                (logAskNeedsCalendar
                  ? !logLinkClientId
                  : !logAskLinked && !logLinkTodoId)
              }
              onClick={() => void logTimeAndClose(logAskTask)}
            >
              {logging === logAskTask.id
                ? "Logging…"
                : logAskNeedsCalendar
                  ? "Add to Basecamp"
                  : "Log to Basecamp"}
            </button>
            <button
              type="button"
              className="linklike"
              onClick={() => void dismissLogAsk(logAskTask)}
            >
              Skip
            </button>
          </div>
          {logAskTask.actual_hours > 0 ? (
            <p className="fc-log-ask-note">
              {logAskTask.actual_hours}h already on the timesheet. This adds to it.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
