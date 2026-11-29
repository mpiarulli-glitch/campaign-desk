"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { DailyNote } from "@/components/hub/DailyNote";
import { AssignTodoPanel } from "@/components/AssignTodoPanel";
import { OWNER_SLUG } from "@/lib/people";
import {
  formatTrackedHours,
  trackedHoursFromForecast,
  trackedHoursSentence,
} from "@/lib/tracked-hours";
import { currentWeek } from "@/lib/week";

type Section = "resources" | "sops" | "training" | "sentiment";
type Sop = { id: string; title: string; category: string };
type Post = { id: string; title: string; kind: string; created_at: string };
type Course = { id: string; slug: string; title: string; kind: string; lesson_count: number };
type HoursRead =
  | { status: "loading" }
  | { status: "ready"; hours: number }
  | { status: "unavailable" };

type WorkType = "email" | "automation" | "other";
type StatusFilter = "all" | "overdue" | "due_soon" | "open" | "completed";

type HubTodo = {
  id: string;
  projectId: string;
  projectName: string;
  clientId: string | null;
  clientName: string;
  title: string;
  listName: string;
  appUrl: string;
  dueOn: string | null;
  completed: boolean;
  workType: WorkType;
  contracted: boolean;
  status: "overdue" | "due_soon" | "open" | "completed";
  loggedHours: number;
  needsTime: boolean;
  assigneeSlugs: string[];
};

type RadarLine = {
  id: string;
  kind: "overdue" | "due_soon" | "approval" | "thread";
  title: string;
  meta: string;
  href: string;
  todoId: string | null;
  clientId: string | null;
};

type HomePayload = {
  syncedAt: string | null;
  todos: HubTodo[];
  radar: {
    overdue: number;
    dueSoon: number;
    staleApprovals: number;
    awaitingReply: number;
    lines: RadarLine[];
  };
  contracted: {
    period: string;
    clients: Array<{
      clientId: string;
      clientName: string;
      email: {
        quota: number;
        delivered: number;
        campaigns: number;
        todos: number;
        todosCheckedOff: number;
        met: boolean;
        missingSlots: number;
        nakedCampaigns: Array<{ id: string; title: string }>;
      } | null;
      automations: Array<{ id: string; name: string; status?: string; live?: boolean; todoId: string | null; checkedOff: boolean; met: boolean }>;
      deliverables: Array<{ id: string; name: string; todoId: string | null; checkedOff: boolean; met: boolean }>;
      basecampTodo: { id: string; title: string; appUrl: string; completed: boolean } | null;
      projectId?: string;
      boardSaysMet: boolean;
      met: boolean;
      pace?: "met" | "on_track" | "behind" | "no_quota";
      paceLabel?: string;
    }>;
  };
  error?: string;
};

type CommandCenter = {
  suggestions: Array<{
    id: string;
    kind: "create_todo" | "nudge";
    title: string;
    detail: string;
    clientName: string;
    assigneeLabel: string;
    capacityNote: string;
    atCapacity: boolean;
  }>;
  queue: Array<{
    id: string;
    kind: "create_todo" | "nudge";
    summary: string;
    title: string;
    clientName: string;
    assignee: string | null;
    dueOn: string | null;
    note: string;
  }>;
  capacity: Array<{ slug: string; label: string; remaining: number }>;
};

function greeting(now = new Date()): string {
  const hour = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Los_Angeles",
    hour: "2-digit",
    hourCycle: "h23",
  })
    .formatToParts(now)
    .find((part) => part.type === "hour")?.value;
  const h = Number(hour || "0");
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

type DeckTarget =
  | { label: string; href: string; keys: string[] }
  | { label: string; section: Section; keys: string[] };

const DECK_TARGETS: DeckTarget[] = [
  { label: "Forecast", href: "/admin/forecast", keys: ["forecast", "hours", "capacity"] },
  { label: "Lifecycle", href: "/admin/lifecycle", keys: ["lifecycle", "clients", "accounts"] },
  { label: "Production", href: "/admin/production", keys: ["production", "shoot", "shoots"] },
  { label: "Campaigns", href: "/admin/campaigns", keys: ["campaign", "campaigns", "reviews"] },
  { label: "Onboarding", href: "/admin/onboarding", keys: ["onboarding", "new client"] },
  { label: "Calendar", href: "/admin/calendar", keys: ["calendar", "sends"] },
  { label: "Whiteboards", href: "/admin/whiteboard", keys: ["whiteboard", "board", "whiteboards"] },
  { label: "Weekly Snapshots", href: "/admin/snapshot/desk", keys: ["snapshot", "snapshots", "weekly"] },
  { label: "SOPs", section: "sops", keys: ["sop", "sops"] },
  { label: "Training", section: "training", keys: ["training", "course", "courses"] },
  { label: "Team pulse", section: "sentiment", keys: ["pulse", "sentiment", "mood"] },
  { label: "Resources", section: "resources", keys: ["resources", "docs", "files"] },
  { label: "Website Ops", href: "/admin/website", keys: ["website", "websites", "landing page", "landing pages"] },
];

const QUICK = DECK_TARGETS.filter((t) => "href" in t).slice(0, 4);

function matchTarget(raw: string): DeckTarget | null {
  const q = raw.trim().toLowerCase();
  if (!q) return null;
  return DECK_TARGETS.find((t) => t.keys.some((k) => q === k || q.includes(k))) || null;
}

function usePacificClock(): string {
  const [label, setLabel] = useState("");
  useEffect(() => {
    const tick = () => {
      setLabel(
        new Intl.DateTimeFormat("en-US", {
          timeZone: "America/Los_Angeles",
          weekday: "short",
          hour: "numeric",
          minute: "2-digit",
        }).format(new Date())
      );
    };
    tick();
    const id = window.setInterval(tick, 30_000);
    return () => window.clearInterval(id);
  }, []);
  return label;
}

function prettyDate(value: string | null): string {
  if (!value) return "No due date";
  const [year, month, day] = value.split("-").map(Number);
  if (!year || !month || !day) return value;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, day)));
}

function hoursLabel(hours: number): string {
  if (hours > 0) {
    const rounded = Math.round(hours * 10) / 10;
    const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
    return `${text}h logged`;
  }
  return "No time";
}

function truncateTitle(value: string, max = 28): string {
  const text = value.trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1).trimEnd()}…`;
}

function statusName(status: HubTodo["status"]): string {
  if (status === "overdue") return "Overdue";
  if (status === "due_soon") return "Due Soon";
  if (status === "completed") return "Done";
  return "On Track";
}

const WORK_LABEL: Record<WorkType, string> = {
  email: "Email",
  automation: "Automation",
  other: "Other",
};

export function HubHome({
  onOpen,
  isAdmin,
  person,
}: {
  onOpen: (s: Section) => void;
  isAdmin: boolean;
  person: string | null;
}) {
  const router = useRouter();
  const clock = usePacificClock();
  const [command, setCommand] = useState("");
  const [reply, setReply] = useState("");
  const [running, setRunning] = useState(false);
  const [hoursRead, setHoursRead] = useState<HoursRead>({ status: "loading" });
  const [sops, setSops] = useState<Sop[]>([]);
  const [posts, setPosts] = useState<Post[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [home, setHome] = useState<HomePayload | null>(null);
  const [homeError, setHomeError] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [workType, setWorkType] = useState<"all" | WorkType>("all");
  const [clientId, setClientId] = useState("all");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [onlyNeedsTime, setOnlyNeedsTime] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [dueDraft, setDueDraft] = useState<Record<string, string>>({});
  const [dueEditId, setDueEditId] = useState<string | null>(null);
  const [commentFor, setCommentFor] = useState<string | null>(null);
  const [commentDraft, setCommentDraft] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rowNote, setRowNote] = useState<Record<string, string>>({});
  const [center, setCenter] = useState<CommandCenter | null>(null);
  const [centerNote, setCenterNote] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState({ assignee: "", dueOn: "", note: "" });
  const hoursSlug = person || OWNER_SLUG;

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    fetch("/api/hub/sops").then((r) => (r.ok ? r.json() : { sops: [] })).then((d) => setSops(d.sops || []));
    fetch("/api/hub/training").then((r) => (r.ok ? r.json() : { posts: [] })).then((d) => setPosts(d.posts || []));
    fetch("/api/hub/courses").then((r) => (r.ok ? r.json() : { courses: [] })).then((d) => setCourses(d.courses || []));
  }, []);

  useEffect(() => {
    let cancelled = false;
    setHoursRead({ status: "loading" });
    fetch(`/api/forecast/${encodeURIComponent(hoursSlug)}?week=${currentWeek()}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { loggedByDate?: Record<string, number>; syncTrackedHours?: number } | null) => {
        if (cancelled) return;
        const hours = trackedHoursFromForecast(d);
        setHoursRead(hours == null ? { status: "unavailable" } : { status: "ready", hours });
      })
      .catch(() => {
        if (!cancelled) setHoursRead({ status: "unavailable" });
      });
    return () => {
      cancelled = true;
    };
  }, [hoursSlug]);

  async function loadHome() {
    const res = await fetch("/api/hub/work");
    if (!res.ok) {
      setHomeError("Couldn't load your to-dos.");
      return;
    }
    const data = (await res.json()) as HomePayload;
    setHome(data);
    setHomeError(data.error || "");
  }

  async function loadCenter() {
    if (!isAdmin) return;
    const res = await fetch("/api/hub/command-center");
    if (!res.ok) return;
    setCenter(await res.json());
  }

  useEffect(() => {
    void loadHome();
    void loadCenter();
    // GET /api/hub/work syncs Basecamp when the cache is empty or stale.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin]);

  useEffect(() => {
    if (!modalOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setModalOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [modalOpen]);

  const latestPost = posts[0] || null;
  const featuredCourse = courses[0] || null;
  const courseCount = courses.length;
  const firstName = person ? person.split("_")[0].replace(/^\w/, (c) => c.toUpperCase()) : "Michael";

  const briefing = useMemo(() => {
    const who = firstName || "there";
    const bits = [`${greeting()}, ${who}. The house is online.`];
    if (hoursRead.status === "ready") bits.push(trackedHoursSentence(hoursRead.hours));
    if (sops.length) bits.push(`${sops.length} SOP${sops.length === 1 ? "" : "s"} on file.`);
    bits.push("Name a system, or a client, and I'll open it.");
    return bits.join(" ");
  }, [firstName, hoursRead, sops.length]);

  function openTarget(target: DeckTarget) {
    setReply(`Opening ${target.label}.`);
    if ("href" in target) router.push(target.href);
    else onOpen(target.section);
  }

  async function runCommand(e: React.FormEvent) {
    e.preventDefault();
    const raw = command.trim();
    if (!raw || running) return;
    const target = matchTarget(raw);
    if (target) {
      openTarget(target);
      return;
    }
    setRunning(true);
    setReply("Looking.");
    try {
      const res = await fetch(`/api/search?q=${encodeURIComponent(raw)}`);
      const data = res.ok ? await res.json() : { hits: [] };
      const hit = (data.hits || [])[0] as { title?: string; href?: string } | undefined;
      if (hit?.href && hit.title) {
        setReply(`Opening ${hit.title}.`);
        router.push(hit.href);
        return;
      }
      setReply("Nothing by that name. Try forecast, lifecycle, production, or a client.");
    } catch {
      setReply("I couldn't reach search. Try one of the systems below.");
    } finally {
      setRunning(false);
    }
  }

  const todos = useMemo(() => home?.todos || [], [home]);
  const clients = useMemo(() => {
    const map = new Map<string, string>();
    for (const todo of todos) {
      if (todo.clientId) map.set(todo.clientId, todo.clientName || "Client");
    }
    for (const client of home?.contracted.clients || []) {
      map.set(client.clientId, client.clientName);
    }
    return [...map.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [todos, home]);

  const scoped = useMemo(() => {
    return todos.filter((todo) => {
      if (workType !== "all" && todo.workType !== workType) return false;
      if (clientId !== "all" && todo.clientId !== clientId) return false;
      return true;
    });
  }, [todos, workType, clientId]);

  const counts = useMemo(() => {
    return {
      open: scoped.filter((todo) => todo.status === "open").length,
      overdue: scoped.filter((todo) => todo.status === "overdue").length,
      dueSoon: scoped.filter((todo) => todo.status === "due_soon").length,
      completed: scoped.filter((todo) => todo.status === "completed").length,
      needsTime: scoped.filter((todo) => todo.needsTime).length,
    };
  }, [scoped]);

  const visible = useMemo(() => {
    return scoped.filter((todo) => {
      if (status !== "all" && todo.status !== status) return false;
      if (onlyNeedsTime && !todo.needsTime) return false;
      return true;
    });
  }, [scoped, status, onlyNeedsTime]);

  function openRadar(kind: "approval" | "thread") {
    const line = home?.radar.lines.find((item) => item.kind === kind);
    if (!line?.href) return;
    if (line.href.startsWith("http")) window.open(line.href, "_blank", "noopener,noreferrer");
    else router.push(line.href);
  }

  function openTodos(next?: { status?: StatusFilter; clientId?: string; needsTime?: boolean }) {
    if (next?.status) setStatus(next.status);
    if (next?.clientId) setClientId(next.clientId);
    setOnlyNeedsTime(Boolean(next?.needsTime));
    setModalOpen(true);
  }

  function changeWorkType(value: "all" | WorkType) {
    setWorkType(value);
    setOnlyNeedsTime(false);
    setModalOpen(true);
  }

  function changeClient(value: string) {
    setClientId(value);
    setOnlyNeedsTime(false);
    setModalOpen(true);
  }

  function changeStatus(value: StatusFilter) {
    setStatus(value);
    setOnlyNeedsTime(false);
    setModalOpen(true);
  }

  function renderFilters() {
    return (
    <div className="hub-filters">
      <label>
        Work type
        <select value={workType} onChange={(event) => changeWorkType(event.target.value as "all" | WorkType)}>
          <option value="all">All</option>
          <option value="email">Email Deliverables</option>
          <option value="automation">Automations</option>
          <option value="other">Other</option>
        </select>
      </label>
      <label>
        Client
        <select value={clientId} onChange={(event) => changeClient(event.target.value)}>
          <option value="all">All</option>
          {clients.map((client) => (
            <option key={client.id} value={client.id}>
              {client.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Status
        <select value={status} onChange={(event) => changeStatus(event.target.value as StatusFilter)}>
          <option value="all">All</option>
          <option value="overdue">Overdue</option>
          <option value="due_soon">Due Soon</option>
          <option value="open">Open</option>
          <option value="completed">Completed</option>
        </select>
      </label>
    </div>
    );
  }

  async function refreshTodos() {
    setRefreshing(true);
    setHomeError("");
    try {
      const res = await fetch("/api/hub/work", { method: "POST" });
      const data = res.ok ? ((await res.json()) as HomePayload) : null;
      if (!data) setHomeError("Couldn't refresh Basecamp.");
      else {
        setHome(data);
        setHomeError(data.error || "");
      }
    } catch {
      setHomeError("Couldn't refresh Basecamp.");
    } finally {
      setRefreshing(false);
    }
  }

  function replaceTodo(next: HubTodo) {
    setHome((current) => {
      if (!current) return current;
      return {
        ...current,
        todos: current.todos.map((todo) => (todo.id === next.id ? next : todo)),
        contracted: {
          ...current.contracted,
          clients: current.contracted.clients.map((client) =>
            client.basecampTodo?.id === next.id
              ? { ...client, basecampTodo: { ...client.basecampTodo, completed: next.completed } }
              : client
          ),
        },
      };
    });
  }

  async function runTodoAction(todo: HubTodo, op: "complete" | "due" | "comment", extra?: { dueOn?: string; body?: string }) {
    setBusyId(todo.id + op);
    setRowNote((notes) => ({ ...notes, [todo.id]: "" }));
    try {
      const res = await fetch("/api/hub/work/actions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ op, todoId: todo.id, ...extra }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setRowNote((notes) => ({ ...notes, [todo.id]: data.error || "Basecamp didn't take that." }));
        return;
      }
      replaceTodo(data.todo as HubTodo);
      if (op === "comment") {
        setCommentFor(null);
        setCommentDraft("");
        setRowNote((notes) => ({ ...notes, [todo.id]: "Comment posted on the to-do." }));
      }
    } catch {
      setRowNote((notes) => ({ ...notes, [todo.id]: "Couldn't reach Basecamp." }));
    } finally {
      setBusyId(null);
    }
  }

  async function runCenter(op: "enqueue" | "execute" | "dismiss" | "edit", body: Record<string, unknown>) {
    setCenterNote("");
    const res = await fetch("/api/hub/command-center", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ op, ...body }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      setCenterNote(data.error || "That action didn't go through.");
      return;
    }
    if (data.center) setCenter(data.center);
    else void loadCenter();
    setEditingId(null);
  }

  const coreRead =
    hoursRead.status === "ready" ? formatTrackedHours(hoursRead.hours) : hoursRead.status === "loading" ? "…" : "—";

  const preview = scoped.slice(0, 6);

  const modal =
    modalOpen && mounted
      ? createPortal(
          <div className="hub-modal" role="presentation" onMouseDown={(event) => {
            if (event.target === event.currentTarget) setModalOpen(false);
          }}>
            <div className="hub-modal-card" role="dialog" aria-modal="true" aria-labelledby="hub-todo-title">
              <header className="hub-modal-head">
                <div className="hub-modal-top">
                  <div>
                    <p className="hub-kicker">Basecamp</p>
                    <h2 id="hub-todo-title">To-dos</h2>
                    <p>
                      {visible.length} showing
                      {onlyNeedsTime ? " · no time logged" : ""}
                    </p>
                  </div>
                  <button type="button" className="hub-text" onClick={() => setModalOpen(false)}>
                    Close
                  </button>
                </div>
                {renderFilters()}
              </header>
              <div className="hub-modal-list">
                <table className="hub-table">
                  <thead>
                    <tr>
                      <th className="hub-col-check" aria-label="Done" />
                      <th>Task</th>
                      <th>Type</th>
                      <th>Due date</th>
                      <th>Time</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visible.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="hub-empty">Nothing in this filter.</td>
                      </tr>
                    ) : (
                      visible.map((todo) => (
                        <Fragment key={todo.id}>
                          <tr className={todo.completed ? "is-done" : ""}>
                            <td className="hub-col-check">
                              <button
                                type="button"
                                className={`hub-box${todo.completed ? " is-on" : ""}`}
                                aria-label={todo.completed ? "Checked off" : "Check off"}
                                disabled={todo.completed || busyId === todo.id + "complete"}
                                onClick={() => void runTodoAction(todo, "complete")}
                              >
                                {todo.completed ? "✓" : ""}
                              </button>
                            </td>
                            <td>
                              <div className="hub-task">
                                {todo.appUrl ? (
                                  <a href={todo.appUrl} target="_blank" rel="noreferrer">{todo.title}</a>
                                ) : (
                                  <strong>{todo.title}</strong>
                                )}
                                <button
                                  type="button"
                                  className="hub-comment-btn"
                                  onClick={() => {
                                    setCommentFor((current) => (current === todo.id ? null : todo.id));
                                    setCommentDraft("");
                                  }}
                                >
                                  Comment
                                </button>
                              </div>
                              <p className="hub-sub">
                                {todo.clientName || todo.projectName || "No client"}
                                {todo.listName ? ` · ${todo.listName}` : ""}
                              </p>
                              {rowNote[todo.id] ? <p className="hub-row-note">{rowNote[todo.id]}</p> : null}
                            </td>
                            <td>
                              <span className={`hub-status is-${todo.workType}`}>{WORK_LABEL[todo.workType]}</span>
                              {todo.contracted ? <span className="hub-status is-contract">Contracted</span> : null}
                            </td>
                            <td>
                              {dueEditId === todo.id ? (
                                <form
                                  className="hub-due-edit"
                                  onSubmit={(event) => {
                                    event.preventDefault();
                                    void runTodoAction(todo, "due", { dueOn: dueDraft[todo.id] ?? todo.dueOn ?? "" });
                                    setDueEditId(null);
                                  }}
                                >
                                  <input
                                    type="date"
                                    aria-label={`Due date for ${todo.title}`}
                                    value={dueDraft[todo.id] ?? todo.dueOn ?? ""}
                                    onChange={(event) =>
                                      setDueDraft((draft) => ({ ...draft, [todo.id]: event.target.value }))
                                    }
                                  />
                                  <button type="submit" className="hub-text" disabled={busyId === todo.id + "due"}>Save</button>
                                </form>
                              ) : (
                                <button
                                  type="button"
                                  className="hub-date"
                                  onClick={() => {
                                    setDueEditId(todo.id);
                                    setDueDraft((draft) => ({ ...draft, [todo.id]: draft[todo.id] ?? todo.dueOn ?? "" }));
                                  }}
                                >
                                  {todo.dueOn ? prettyDate(todo.dueOn) : "Set date"}
                                </button>
                              )}
                            </td>
                            <td>
                              <span className={todo.loggedHours > 0 ? "hub-status is-time" : todo.needsTime ? "hub-status is-missing" : "hub-status is-quiet"}>
                                {todo.loggedHours > 0 ? hoursLabel(todo.loggedHours) : todo.needsTime ? "No time" : "—"}
                              </span>
                            </td>
                            <td>
                              <span className={`hub-status is-${todo.status}`}>{statusName(todo.status)}</span>
                            </td>
                          </tr>
                          {commentFor === todo.id ? (
                            <tr key={`${todo.id}-comment`} className="hub-comment-row">
                              <td colSpan={6}>
                                <form
                                  className="hub-comment"
                                  onSubmit={(event) => {
                                    event.preventDefault();
                                    void runTodoAction(todo, "comment", { body: commentDraft });
                                  }}
                                >
                                  <label>
                                    Comment on this to-do
                                    <textarea
                                      value={commentDraft}
                                      onChange={(event) => setCommentDraft(event.target.value)}
                                      rows={2}
                                      placeholder="Leave a note on the Basecamp to-do"
                                    />
                                  </label>
                                  <button type="submit" className="hub-text" disabled={busyId === todo.id + "comment" || !commentDraft.trim()}>
                                    Post comment
                                  </button>
                                </form>
                              </td>
                            </tr>
                          ) : null}
                        </Fragment>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <div className="deck hub-home">
      <header className="hub-head">
        <div className="hub-head-copy">
          <p className="deck-kicker">
            <span className="deck-live" aria-hidden />
            Marketing Empire
            {clock ? <span className="deck-clock">{clock} PT</span> : null}
          </p>
          <div className="hub-head-row">
            <h1>
              {greeting()}
              {firstName ? `, ${firstName}` : ""}.
            </h1>
            <p className="hub-hours">
              <b>{coreRead}</b>
              <span>tracked</span>
            </p>
          </div>
          <p className="hub-brief">{briefing}</p>
        </div>
        <div className="hub-head-tools">
          <form className="deck-command" onSubmit={(e) => void runCommand(e)}>
            <label htmlFor="deck-command">Open</label>
            <div className="deck-command-row">
              <input
                id="deck-command"
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                placeholder="Forecast, lifecycle, Swing Inn…"
                autoComplete="off"
                spellCheck={false}
              />
              <button type="submit" disabled={running || !command.trim()}>
                {running ? "…" : "Open"}
              </button>
            </div>
          </form>
          {reply ? <p className="deck-reply" role="status">{reply}</p> : null}
          <div className="deck-quick">
            {QUICK.map((t) => (
              <button key={t.label} type="button" onClick={() => openTarget(t)}>
                {t.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      <section className="hub-kpis" aria-label="Needs attention">
        <button type="button" className="is-overdue" onClick={() => openTodos({ status: "overdue" })}>
          <b>{home?.radar.overdue ?? "—"}</b>
          <span>Overdue</span>
        </button>
        <button type="button" className="is-soon" onClick={() => openTodos({ status: "due_soon" })}>
          <b>{home?.radar.dueSoon ?? "—"}</b>
          <span>Due in 48h</span>
        </button>
        <button type="button" className="is-approval" onClick={() => openRadar("approval")}>
          <b>{home?.radar.staleApprovals ?? "—"}</b>
          <span>Stale approvals</span>
        </button>
        <button type="button" className="is-reply" onClick={() => openRadar("thread")}>
          <b>{home?.radar.awaitingReply ?? "—"}</b>
          <span>Waiting on reply</span>
        </button>
      </section>

      <section className="hub-sheet" aria-label="Priority">
        <div className="hub-sheet-head hub-sheet-head-row">
          <div>
            <h2>Priority</h2>
            <p>Your overdue and due-soon to-dos, stale client approvals, and replies from the last two weeks.</p>
          </div>
          <button type="button" className="hub-text" onClick={() => openTodos()}>View all</button>
        </div>
        <div className="hub-sheet-scroll">
          <table className="hub-table">
            <thead>
              <tr>
                <th>Item</th>
                <th>Client</th>
                <th>Category</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {(home?.radar.lines || []).length === 0 ? (
                <tr><td colSpan={5} className="hub-empty">Nothing needs attention.</td></tr>
              ) : (
                home?.radar.lines.map((line) => {
                  const client = line.meta.split(" · ")[0] || "—";
                  const category = line.kind === "approval" ? "Approval" : line.kind === "thread" ? "Reply" : "To-do";
                  const tone = line.kind === "overdue" ? "overdue" : line.kind === "due_soon" ? "due_soon" : line.kind === "approval" ? "approval" : "reply";
                  const label = line.kind === "overdue" ? "Overdue" : line.kind === "due_soon" ? "Due Soon" : line.kind === "approval" ? "Waiting" : "Reply";
                  return (
                    <tr key={line.id}>
                      <td className="hub-strong">{line.title}</td>
                      <td>{client}</td>
                      <td>{category}</td>
                      <td><span className={`hub-status is-${tone}`}>{label}</span></td>
                      <td>
                        {line.todoId ? (
                          <button type="button" className="hub-text" onClick={() => openTodos({ clientId: line.clientId || "all", status: line.kind === "overdue" ? "overdue" : "due_soon" })}>
                            Open
                          </button>
                        ) : (
                          <a className="hub-text" href={line.href} {...(line.href.startsWith("http") ? { target: "_blank", rel: "noreferrer" } : {})}>
                            Open
                          </a>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="hub-panel" aria-labelledby="hub-work-title">
        <div className="hub-toolbar">
          <div>
            <h2 id="hub-work-title">My work</h2>
            <p>Basecamp to-dos, with contracted email and automation called out.</p>
          </div>
          {renderFilters()}
          <div className="hub-panel-actions">
            <button type="button" className="hub-text" onClick={() => openTodos({ status: "all", needsTime: true })}>
              {counts.needsTime} with no time
            </button>
            <button type="button" className="hub-text" onClick={() => void refreshTodos()} disabled={refreshing}>
              {refreshing ? "Refreshing…" : "Refresh"}
            </button>
            <button type="button" className="hub-primary" onClick={() => openTodos()}>
              View To-Dos
            </button>
          </div>
        </div>
        {homeError ? <p className="hub-row-note">{homeError}</p> : null}
        <div className="hub-sheet">
          <div className="hub-sheet-scroll">
            <table className="hub-table">
              <thead>
                <tr>
                  <th>Task</th>
                  <th>Client</th>
                  <th>Type</th>
                  <th>Due</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {preview.length === 0 ? (
                  <tr><td colSpan={5} className="hub-empty">No to-dos in this view.</td></tr>
                ) : (
                  preview.map((todo) => (
                    <tr key={todo.id} className="is-click" onClick={() => openTodos({ clientId: todo.clientId || "all" })}>
                      <td className="hub-strong">{todo.title}</td>
                      <td>{todo.clientName || "—"}</td>
                      <td><span className={`hub-status is-${todo.workType}`}>{WORK_LABEL[todo.workType]}</span></td>
                      <td className="hub-nums">{todo.dueOn ? prettyDate(todo.dueOn) : "—"}</td>
                      <td><span className={`hub-status is-${todo.status}`}>{statusName(todo.status)}</span></td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section className="hub-sheet" aria-labelledby="hub-contract-title">
        <div className="hub-sheet-head">
          <h2 id="hub-contract-title">Contracted</h2>
          <p>{home?.contracted.period || "This month"} · email quota from Campaign Desk, automations from live status.</p>
        </div>
        <div className="hub-sheet-scroll">
          <table className="hub-table">
            <thead>
              <tr>
                <th>Client</th>
                <th>Email quota</th>
                <th>Automations</th>
                <th>Basecamp to-do</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {(home?.contracted.clients || []).length === 0 ? (
                <tr><td colSpan={5} className="hub-empty">No contracted email or automation work on file.</td></tr>
              ) : (
                home?.contracted.clients.map((client) => {
                  const quota = client.email?.quota || 0;
                  const delivered = client.email?.delivered || 0;
                  const pct = quota > 0 ? Math.min(100, Math.round((delivered / quota) * 100)) : 0;
                  const live = client.automations.filter((item) => item.live || item.status === "live").length;
                  const pace = client.pace || (client.met ? "met" : "on_track");
                  const label = client.paceLabel || (pace === "met" ? "Met" : pace === "behind" ? "Behind" : "On track");
                  const tone = pace === "met" ? "met" : pace === "behind" ? "behind" : "look";
                  const bc = client.basecampTodo;
                  return (
                    <tr key={client.clientId}>
                      <td>
                        <button type="button" className="hub-linkish" onClick={() => openTodos({ clientId: client.clientId, status: "all" })}>
                          {client.clientName}
                        </button>
                      </td>
                      <td>
                        {quota > 0 ? (
                          <div className="hub-quota">
                            <span className="hub-meter" aria-hidden><span style={{ width: `${pct}%` }} /></span>
                            <span className="hub-nums">{delivered}/{quota} this month</span>
                          </div>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="hub-nums">
                        {client.automations.length ? `${live}/${client.automations.length} live` : "—"}
                      </td>
                      <td>
                        {bc ? (
                          <div className="hub-bc-todo">
                            {bc.appUrl ? (
                              <a href={bc.appUrl} target="_blank" rel="noreferrer" title={bc.title}>
                                {truncateTitle(bc.title)}
                              </a>
                            ) : (
                              <span title={bc.title}>{truncateTitle(bc.title)}</span>
                            )}
                            {bc.completed ? (
                              <span className="hub-status is-completed">Checked off</span>
                            ) : (
                              <button
                                type="button"
                                className="hub-text"
                                disabled={busyId === bc.id + "complete"}
                                onClick={() =>
                                  void runTodoAction(
                                    {
                                      id: bc.id,
                                      projectId: client.projectId || "",
                                      projectName: client.clientName,
                                      clientId: client.clientId,
                                      clientName: client.clientName,
                                      title: bc.title,
                                      listName: "",
                                      appUrl: bc.appUrl,
                                      dueOn: null,
                                      completed: false,
                                      workType: "email",
                                      contracted: true,
                                      status: "open",
                                      loggedHours: 0,
                                      needsTime: false,
                                      assigneeSlugs: [],
                                    },
                                    "complete"
                                  )
                                }
                              >
                                Check off
                              </button>
                            )}
                          </div>
                        ) : (
                          <span className="hub-quiet-dash">—</span>
                        )}
                      </td>
                      <td><span className={`hub-status is-${tone}`}>{label}</span></td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {isAdmin && (center?.queue.length || 0) > 0 ? (
        <section className="hub-panel" aria-labelledby="hub-command-title">
          <div className="hub-panel-head">
            <div>
              <h2 id="hub-command-title">Command center</h2>
              <p>Queued actions waiting for a decision. Nothing emails the team.</p>
            </div>
          </div>
          {centerNote ? <p className="hub-row-note">{centerNote}</p> : null}
          <div className="hub-sheet">
            <div className="hub-sheet-scroll">
              <table className="hub-table">
                <thead>
                  <tr>
                    <th>Action</th>
                    <th>Client</th>
                    <th>Owner</th>
                    <th>Reason</th>
                    <th>Decision</th>
                  </tr>
                </thead>
                <tbody>
                  {center?.queue.map((item) => (
                    <Fragment key={item.id}>
                      <tr>
                        <td className="hub-strong">{item.title || item.summary}</td>
                        <td>{item.clientName || "—"}</td>
                        <td>{item.assignee || "—"}</td>
                        <td className="hub-reason">{item.summary}</td>
                        <td>
                          <div className="hub-queue-actions">
                            <button type="button" className="hub-text" onClick={() => void runCenter("execute", { id: item.id })}>Approve</button>
                            <button
                              type="button"
                              className="hub-text"
                              onClick={() => {
                                setEditingId((current) => (current === item.id ? null : item.id));
                                setEditDraft({ assignee: item.assignee || "", dueOn: item.dueOn || "", note: item.note || "" });
                              }}
                            >
                              Edit
                            </button>
                            <button type="button" className="hub-text" onClick={() => void runCenter("dismiss", { id: item.id })}>Dismiss</button>
                          </div>
                        </td>
                      </tr>
                      {editingId === item.id ? (
                        <tr>
                          <td colSpan={5}>
                            <form
                              className="hub-edit"
                              onSubmit={(event) => {
                                event.preventDefault();
                                void runCenter("edit", {
                                  id: item.id,
                                  patch: { assignee: editDraft.assignee, dueOn: editDraft.dueOn, note: editDraft.note },
                                });
                              }}
                            >
                              <label>
                                Assignee
                                <select value={editDraft.assignee} onChange={(event) => setEditDraft((draft) => ({ ...draft, assignee: event.target.value }))}>
                                  <option value="">Unassigned</option>
                                  {(center?.capacity || []).map((personRow) => (
                                    <option key={personRow.slug} value={personRow.slug}>
                                      {personRow.label} · {personRow.remaining}h open
                                    </option>
                                  ))}
                                </select>
                              </label>
                              <label>
                                Due
                                <input type="date" value={editDraft.dueOn} onChange={(event) => setEditDraft((draft) => ({ ...draft, dueOn: event.target.value }))} />
                              </label>
                              <label>
                                Note
                                <textarea rows={2} value={editDraft.note} onChange={(event) => setEditDraft((draft) => ({ ...draft, note: event.target.value }))} />
                              </label>
                              <button type="submit" className="hub-text">Save</button>
                            </form>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      ) : null}

      {isAdmin ? (
        <details className="hub-fold">
          <summary>Assign a Basecamp to-do</summary>
          <AssignTodoPanel />
        </details>
      ) : null}

      <details className="hub-fold">
        <summary>Library, notes, and training</summary>
        <div className="hub-library">
          <DailyNote />
          <div className="hub-library-links">
            <Link href="/admin/forecast">Forecasts</Link>
            <button type="button" onClick={() => onOpen("resources")}>
              Docs and files
            </button>
            <button type="button" onClick={() => onOpen("sops")}>
              SOPs{sops.length ? ` · ${sops.length}` : ""}
            </button>
            <button type="button" onClick={() => onOpen("training")}>
              Training
              {featuredCourse ? ` · ${featuredCourse.title}` : latestPost ? ` · ${latestPost.title}` : ""}
              {courseCount > 1 ? ` · ${courseCount} courses` : ""}
            </button>
            <button type="button" onClick={() => onOpen("sentiment")}>
              Team pulse
            </button>
          </div>
        </div>
      </details>

      {modal}
    </div>
  );
}
