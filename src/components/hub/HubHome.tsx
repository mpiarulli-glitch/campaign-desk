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

} from "@/lib/tracked-hours";


type Section = "resources" | "sops" | "training" | "sentiment";
type Sop = { id: string; title: string; category: string };
type Post = { id: string; title: string; kind: string; created_at: string };
type Course = { id: string; slug: string; title: string; kind: string; lesson_count: number };
type HoursRead =
  | { status: "loading" }
  | { status: "ready"; hours: number }
  | { status: "unavailable" };

type WorkType = "email" | "automation" | "other";
type StatusFilter = "all" | "open" | "overdue" | "due_soon" | "due_week" | "no_due" | "completed";
type ContractedFilter = "all" | "yes" | "no";
type TimeFilter = "all" | "none" | "some";
type SortKey = "due" | "client" | "status" | "updated";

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
  updatedAt?: string;
};

type HomePayload = {
  syncedAt: string | null;
  lastCompleteSync?:string;
  syncWarning?:string;
  syncAlerts?:string[];
  lead?: boolean;
  viewer?: string | null;
  people?: Array<{ slug: string; label: string }>;
  todos: HubTodo[];
  error?: string;
};

type DailyPlan = {
 tasks?: {task_date:string;kind:string;completed:number;notes:string;client:string;start_time:string}[];
 syncItems?: {date:string;kind:string;title:string;startTime:string|null;source:string;hours:number}[];
 loggedByDate?: Record<string,number>; syncTrackedHours?: number;
};
type DeckTarget =
  | { label: string; href: string; keys: string[] }
  | { label: string; section: Section; keys: string[] };

const DECK_TARGETS: DeckTarget[] = [
  { label: "Forecast", href: "/admin/forecast", keys: ["forecast", "hours", "capacity"] },
  { label: "Email Department Hub", href: "/admin/lifecycle", keys: ["lifecycle", "email department", "clients", "accounts"] },
  { label: "Video Production Hub", href: "/admin/video", keys: ["video", "videographers", "script library", "scripts", "script creator"] },
  { label: "Productions", href: "/admin/production", keys: ["production", "shoot", "shoots"] },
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
          weekday: "long", month: "long", day: "numeric",
        }).format(new Date())
      );
    };
    tick();
    const id = window.setInterval(tick, 30_000);
    return () => window.clearInterval(id);
  }, []);
  return label;
}

function pacificYmd(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function addDays(ymd: string, days: number): string {
  const [year, month, day] = ymd.split("-").map(Number);
  const date = new Date(Date.UTC(year, (month || 1) - 1, day || 1));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function pacificWeek(now = new Date()): { start: string; end: string } {
  const ymd = pacificYmd(now);
  const [year, month, day] = ymd.split("-").map(Number);
  const weekday = new Date(Date.UTC(year, (month || 1) - 1, day || 1)).getUTCDay();
  const mondayOffset = weekday === 0 ? -6 : 1 - weekday;
  const start = addDays(ymd, mondayOffset);
  return { start, end: addDays(start, 6) };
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

function statusName(status: HubTodo["status"]): string {
  if (status === "overdue") return "Overdue";
  if (status === "due_soon") return "Due Soon";
  if (status === "completed") return "Done";
  return "On Track";
}

function rosterSlug(slug: string): string {
  const value = slug.trim().toLowerCase();
  if (value === "owner" || value === "michael piarulli" || value === "piarulli michael") return "michael";
  return value;
}

function assignedTo(todo: HubTodo, slug: string): boolean {
  const want = rosterSlug(slug);
  return todo.assigneeSlugs.some((item) => rosterSlug(item) === want);
}

function clientKey(todo: HubTodo): string {
  if (todo.clientId) return todo.clientId;
  if (todo.clientName) return `name:${todo.clientName}`;
  return "";
}

const WORK_LABEL: Record<WorkType, string> = {
  email: "Email",
  automation: "Automation",
  other: "Other",
};

const STATUS_RANK: Record<HubTodo["status"], number> = {
  overdue: 0,
  due_soon: 1,
  open: 2,
  completed: 3,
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
  const [editingLinks,setEditingLinks]=useState(false);
  const [showFilters,setShowFilters]=useState(false);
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
  const [query, setQuery] = useState("");
  const [workType, setWorkType] = useState<"all" | WorkType>("all");
  const [clientId, setClientId] = useState("all");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [contracted, setContracted] = useState<ContractedFilter>("all");
  const [time, setTime] = useState<TimeFilter>("all");
  const [assignee, setAssignee] = useState("mine");
  const [sort, setSort] = useState<SortKey>("due");
  const [modalOpen, setModalOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [dueDraft, setDueDraft] = useState<Record<string, string>>({});
  const [dueEditId, setDueEditId] = useState<string | null>(null);
  const [commentFor, setCommentFor] = useState<string | null>(null);
  const [commentDraft, setCommentDraft] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rowNote, setRowNote] = useState<Record<string, string>>({});
  const [plan,setPlan]=useState<DailyPlan|null>(null);
  const [shortcuts,choose]=useState(QUICK.map(t=>t.label));
  const hoursSlug = person || OWNER_SLUG;
  const prefKey="hub-shortcuts:"+hoursSlug;
  useEffect(()=>{
    try {
      const saved=JSON.parse(localStorage.getItem(prefKey)||"null");
      choose(Array.isArray(saved)?saved:QUICK.map(t=>t.label));
    } catch { choose(QUICK.map(t=>t.label)); }
  },[prefKey]);
  const viewerSlug = home?.viewer || person || (isAdmin ? OWNER_SLUG : "");
  const lead = Boolean(home?.lead || isAdmin);
  const [filterAccount, setFilterAccount] = useState<string | null>(null);
  const filterKey = viewerSlug ? `cd-hub-work-filters:${viewerSlug}` : null;
  useEffect(() => {
    if (!filterKey) return;
    try {
      const saved = JSON.parse(localStorage.getItem(filterKey) || "null");
      if (saved) {
        if (typeof saved.query === "string") setQuery(saved.query);
        if (["all", "email", "automation", "other"].includes(saved.workType)) setWorkType(saved.workType);
        if (typeof saved.clientId === "string") setClientId(saved.clientId);
        if (["all", "open", "overdue", "due_soon", "due_week", "no_due", "completed"].includes(saved.status)) setStatus(saved.status);
        if (["all", "yes", "no"].includes(saved.contracted)) setContracted(saved.contracted);
        if (["all", "none", "some"].includes(saved.time)) setTime(saved.time);
        if (["due", "client", "status", "updated"].includes(saved.sort)) setSort(saved.sort);
      }
    } catch { /* Device preferences are optional. */ }
    setFilterAccount(filterKey);
  }, [filterKey]);
  useEffect(() => {
    if (!filterKey || filterAccount !== filterKey) return;
    try { localStorage.setItem(filterKey, JSON.stringify({ query, workType, clientId, status, contracted, time, sort })); } catch { /* Device preferences are optional. */ }
  }, [filterKey, filterAccount, query, workType, clientId, status, contracted, time, sort]);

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
    fetch(`/api/forecast/${encodeURIComponent(hoursSlug)}?week=${pacificWeek().start}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: DailyPlan|null) => {
        if (cancelled) return;
        setPlan(d);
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
    setHomeError(data.error || data.syncWarning || "");
  }

  useEffect(() => {
    void loadHome().catch(()=>setHomeError("Could not refresh Basecamp."));
  }, []);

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
  const todayKey=pacificYmd();
  const syncedToday=(plan?.syncItems||[]).filter(x=>x.date===todayKey);
  const todayHours=(plan?.loggedByDate?.[todayKey]||0)+syncedToday.filter(x=>x.source==="actual").reduce((n,x)=>n+x.hours,0);
  const agenda=[
    ...(plan?.tasks||[]).filter(t=>t.task_date===todayKey && !t.completed).map(t=>({time:t.start_time, name:t.notes||t.client,meeting:t.kind==="meeting"})),
    ...syncedToday.filter(x=>x.source==="estimate").map(x=>({time:x.startTime,name:x.title,meeting:x.kind==="event"}))
  ].sort((a,b)=>(a.time||"99").localeCompare(b.time||"99"));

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
      const key = clientKey(todo);
      if (key) map.set(key, todo.clientName || todo.projectName || "Client");
    }
    return [...map.entries()]
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [todos]);

  const teammates = useMemo(() => {
    const rows = home?.people || [];
    return [...rows].sort((a, b) => a.label.localeCompare(b.label));
  }, [home]);

  const week = useMemo(() => pacificWeek(), []);

  const filtersActive =
    query.trim() !== "" ||
    workType !== "all" ||
    clientId !== "all" ||
    status !== "all" ||
    contracted !== "all" ||
    time !== "all" ||
    sort !== "due" ||
    (lead && assignee !== "mine");

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const rows = todos.filter((todo) => {
      if (lead) {
        if (assignee === "mine" && viewerSlug && !assignedTo(todo, viewerSlug)) return false;
        if (assignee !== "mine" && assignee !== "all" && !assignedTo(todo, assignee)) return false;
      }
      if (workType !== "all" && todo.workType !== workType) return false;
      if (clientId !== "all" && clientKey(todo) !== clientId) return false;
      if (contracted === "yes" && !todo.contracted) return false;
      if (contracted === "no" && todo.contracted) return false;
      if (time === "none" && todo.loggedHours > 0) return false;
      if (time === "some" && todo.loggedHours <= 0) return false;
      if (status === "open" && todo.completed) return false;
      if (status === "overdue" && todo.status !== "overdue") return false;
      if (status === "due_soon" && todo.status !== "due_soon") return false;
      if (status === "completed" && !todo.completed) return false;
      if (status === "no_due" && (todo.completed || todo.dueOn)) return false;
      if (status === "due_week") {
        if (!todo.dueOn || todo.dueOn < week.start || todo.dueOn > week.end) return false;
      }
      if (needle) {
        const hay = `${todo.title} ${todo.clientName} ${todo.projectName} ${todo.listName}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
    rows.sort((a, b) => {
      if (sort === "client") {
        return (a.clientName || a.projectName).localeCompare(b.clientName || b.projectName) || a.title.localeCompare(b.title);
      }
      if (sort === "status") {
        return STATUS_RANK[a.status] - STATUS_RANK[b.status] || a.title.localeCompare(b.title);
      }
      if (sort === "updated") {
        return (b.updatedAt || "").localeCompare(a.updatedAt || "") || a.title.localeCompare(b.title);
      }
      if (a.completed !== b.completed) return a.completed ? 1 : -1;
      if (!a.dueOn && !b.dueOn) return a.title.localeCompare(b.title);
      if (!a.dueOn) return 1;
      if (!b.dueOn) return -1;
      return a.dueOn.localeCompare(b.dueOn) || a.title.localeCompare(b.title);
    });
    return rows;
  }, [todos, lead, assignee, viewerSlug, workType, clientId, contracted, time, status, query, sort, week]);

  function touch(open: boolean) {
    if (open) setModalOpen(true);
  }

  function resetFilters() {
    setQuery("");
    setWorkType("all");
    setClientId("all");
    setStatus("all");
    setContracted("all");
    setTime("all");
    setAssignee("mine");
    setSort("due");
  }

  function renderFilters(openOnChange: boolean) {
    return (
      <div className="hub-filters">
        <label className="hub-search">
          Search
          <input
            type="search"
            value={query}
            placeholder="Task, client, or list"
            aria-label="Search to-dos"
            onChange={(event) => {
              setQuery(event.target.value);
              touch(openOnChange);
            }}
          />
        </label>
        <label>
          Work type
          <select
            value={workType}
            onChange={(event) => {
              setWorkType(event.target.value as "all" | WorkType);
              touch(openOnChange);
            }}
          >
            <option value="all">All</option>
            <option value="email">Email Deliverables</option>
            <option value="automation">Automations</option>
            <option value="other">Other</option>
          </select>
        </label>
        <label>
          Client
          <select
            value={clientId}
            onChange={(event) => {
              setClientId(event.target.value);
              touch(openOnChange);
            }}
          >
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
          <select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value as StatusFilter);
              touch(openOnChange);
            }}
          >
            <option value="all">All</option>
            <option value="open">Open</option>
            <option value="overdue">Overdue</option>
            <option value="due_soon">Due in 48h</option>
            <option value="due_week">Due This Week</option>
            <option value="no_due">No Due Date</option>
            <option value="completed">Completed</option>
          </select>
        </label>
        <label>
          Contracted
          <select
            value={contracted}
            onChange={(event) => {
              setContracted(event.target.value as ContractedFilter);
              touch(openOnChange);
            }}
          >
            <option value="all">All</option>
            <option value="yes">Contracted Only</option>
            <option value="no">Non-Contracted</option>
          </select>
        </label>
        <label>
          Time logged
          <select
            value={time}
            onChange={(event) => {
              setTime(event.target.value as TimeFilter);
              touch(openOnChange);
            }}
          >
            <option value="all">All</option>
            <option value="none">No Time Logged</option>
            <option value="some">Has Time Logged</option>
          </select>
        </label>
        {lead ? (
          <label>
            Assignee
            <select
              value={assignee}
              onChange={(event) => {
                setAssignee(event.target.value);
                touch(openOnChange);
              }}
            >
              <option value="mine">My To-Dos</option>
              <option value="all">All Team</option>
              {teammates.map((member) => (
                <option key={member.slug} value={member.slug}>
                  {member.label}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label>
          Sort
          <select
            value={sort}
            onChange={(event) => {
              setSort(event.target.value as SortKey);
              touch(openOnChange);
            }}
          >
            <option value="due">Due Date (Soonest)</option>
            <option value="client">Client (A–Z)</option>
            <option value="status">Status</option>
            <option value="updated">Recently Updated</option>
          </select>
        </label>
        {filtersActive ? (
          <button type="button" className="hub-reset" onClick={resetFilters}>
            Reset filters
          </button>
        ) : null}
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
        setHome(prev=>({...data,syncAlerts:prev?.syncAlerts}));
        setHomeError(data.error || data.syncWarning || "");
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
      return { ...current, todos: current.todos.map((todo) => (todo.id === next.id ? { ...todo, ...next } : todo)) };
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

  const coreRead =
    hoursRead.status === "ready" ? formatTrackedHours(hoursRead.hours) : hoursRead.status === "loading" ? "…" : "—";

  const modal =
    modalOpen && mounted
      ? createPortal(
          <div
            className="hub-modal"
            role="presentation"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) setModalOpen(false);
            }}
          >
            <div className="hub-modal-card" role="dialog" aria-modal="true" aria-labelledby="hub-todo-title">
              <header className="hub-modal-head">
                <div className="hub-modal-top">
                  <div>
                    <p className="hub-kicker">Basecamp</p>
                    <h2 id="hub-todo-title">To-dos</h2>
                    <p>{visible.length} showing</p>
                  </div>
                  <button type="button" className="hub-text" onClick={() => setModalOpen(false)}>
                    Close
                  </button>
                </div>
                {renderFilters(false)}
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
                            <tr className="hub-comment-row">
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
      <header className="day-heading">
        <div><h1>Today</h1><span>{clock}</span></div>
        <div className="day-hours">
          <div><strong>{plan ? formatTrackedHours(todayHours) + "h" : "—"}</strong>Today</div>
          <div><strong>{coreRead}{hoursRead.status === "ready" && "h"}</strong>This week</div>
        </div>
      </header>
      <div className="day-layout">
        <section className="day-panel">
          <div className="day-line"><h2>Schedule</h2><Link href="/admin/forecast">View Forecast →</Link></div>
          {!plan ? <p>{hoursRead.status === "loading" ? "Loading schedule…" : "Schedule unavailable"}</p> :
            !agenda.length ? <p>Nothing scheduled for today.</p> :
            <div className="day-agenda">{agenda.map((item,i)=>{
              const [hour,minute]=(item.time||"").split(":");
              return <div className="day-slot" key={i}>
                <time>{hour ? (Number(hour)%12||12)+":"+minute+(Number(hour)<12?" AM":" PM") : "Anytime"}</time>
                <span>{item.name}</span>
                <small className={item.meeting?"day-meeting":""}>{item.meeting?"Meeting":"Task"}</small>
              </div>
            })}</div>}
        </section>
        <section className="day-panel">
          <div className="day-line"><h2>Shortcuts</h2>
            <button type="button" aria-label="Edit shortcuts" aria-expanded={editingLinks} onClick={()=>setEditingLinks(!editingLinks)}>{editingLinks?"Done":"Edit"}</button>
          </div>
          {editingLinks ? <div className="day-options">
            {DECK_TARGETS.filter(t=>!["Onboarding","Website Ops"].includes(t.label)).map(t=><label key={t.label}>
              <input type="checkbox" checked={shortcuts.includes(t.label)} onChange={e=>{
                const next=e.target.checked?[...shortcuts,t.label]:shortcuts.filter(x=>x!==t.label);
                choose(next);
                try{localStorage.setItem(prefKey,JSON.stringify(next))}catch{setReply("Changes only apply for this visit.")}
              }}/> {t.label}</label>)}
          </div> : <>
            <div className="day-links">
              {DECK_TARGETS.filter(t=>shortcuts.includes(t.label)).map(t=>
                <button key={t.label} type="button" onClick={()=>openTarget(t)}>{t.label}<span aria-hidden>›</span></button>)}
            </div>
            <form className="day-search" onSubmit={(e)=>void runCommand(e)}>
              <input value={command} onChange={e=>setCommand(e.target.value)} aria-label="Open a client or page" placeholder="Find a client or page" />
              <button disabled={running||!command.trim()}>{running?"…":"Open"}</button>
            </form>
          </>}
          {reply && <p role="status">{reply}</p>}
        </section>
      </div>
      <section className="hub-launcher" aria-labelledby="hub-todo-launch">
        <div className="hub-launcher-top">
          <div>
            <h2 id="hub-todo-launch">Basecamp To-Dos</h2>
            <p>{visible.length} in this view{home?.lastCompleteSync ? " · Last full sync "+new Date(home.lastCompleteSync).toLocaleString():home?.syncedAt?" · Last task update "+new Date(home.syncedAt).toLocaleString():""}</p>
          </div>
          <div className="hub-launcher-actions">
            <button type="button" className="hub-text" aria-expanded={showFilters} onClick={()=>setShowFilters(!showFilters)}>{showFilters?"Hide filters":filtersActive?"Filters •":"Filters"}</button>
            <button type="button" className="hub-text" onClick={() => void refreshTodos()} disabled={refreshing}>
              {refreshing ? "Refreshing…" : "Refresh"}
            </button>
            <button type="button" className="hub-primary" onClick={() => setModalOpen(true)}>
              Open To-Dos
            </button>
          </div>
        </div>
        {homeError ? <p className="hub-row-note">{homeError}</p> : null}
        {showFilters && renderFilters(true)}
      </section>

      {isAdmin && !!home?.syncAlerts?.length && <details className="hub-fold day-sync">
        <summary>Sync issues ({home.syncAlerts.length})</summary>
        {home.syncAlerts.map(subject=><p key={subject}>{subject} · Check connection and refresh.</p>)}
      </details>}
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
