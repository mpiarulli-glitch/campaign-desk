"use client";

import Link from "next/link";
import { usableEmail } from "@/lib/email-address";
import { isWeekdayYmd, nextMondayFriday, WEEKDAY_ONLY_ERROR } from "@/lib/scheduling-rules";
import { FailuresPanel } from "@/components/FailuresPanel";
import { MissingBasecampProjects } from "@/components/MissingBasecampProjects";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";

type ColorWeek = "purple" | "red" | "blue" | "green" | "";
type Cadence = "monthly" | "bi_monthly" | "quarterly" | "";
type CycleStatus =
  | "not_configured"
  | "inactive"
  | "not_due"
  | "due"
  // Hand-set only. The cadence engine never produces this one.
  | "outreach_sent"
  | "requested"
  | "scheduled"
  | "sent";

const CADENCE_LABEL: Record<Cadence, string> = {
  monthly: "Monthly",
  bi_monthly: "Bi-Monthly",
  quarterly: "Quarterly",
  "": "—",
};

const STATUS_LABEL: Record<CycleStatus, string> = {
  not_configured: "Not configured",
  inactive: "Inactive",
  not_due: "Not due yet",
  due: "Due",
  outreach_sent: "Outreach sent",
  requested: "Requested",
  scheduled: "Scheduled",
  sent: "Sent",
};

// The hand-set status choices. "" hands the row back to the cadence engine,
// which is why it reads as "Automatic" rather than as an empty option.
//
// The ones that mean the client is handled also stop the outreach, and say so
// on the option itself. Choosing "Requested" is a statement that they already
// asked, so continuing to chase them would be the exact nag worth avoiding.
const STATUS_OVERRIDE_OPTIONS = [
  { value: "", label: "Automatic" },
  { value: "not_due", label: "Not due yet" },
  { value: "due", label: "Due" },
  { value: "outreach_sent", label: "Outreach sent" },
  { value: "requested", label: "Requested (stops outreach)" },
  { value: "scheduled", label: "Scheduled (stops outreach)" },
  { value: "sent", label: "Sent (stops outreach)" },
  { value: "inactive", label: "Inactive (stops outreach)" },
];

// Statuses that mean handled. Mirrors HANDLED_STATUSES in cadence.ts, which is
// what the sweep actually enforces.
const HANDLED: CycleStatus[] = ["requested", "scheduled", "sent", "inactive"];

type Client = {
  id: string;
  name: string;
  active: number;
  contact_name: string;
  contact_email: string;
  contact_phone: string;
  account_manager: string;
  color_week: ColorWeek;
  production_cadence: Cadence;
  last_production_date: string | null;
  schedule_token: string | null;
  production_enrolled: number;
  basecamp_contact_id: number;
  status_override: string;
  outreach_paused: number;
  basecamp_project_id: string;
  videographer_id: string;
};

type Videographer = {
  id: string;
  name: string;
  active: number;
  // Comma-separated day numbers, 0 = Sunday. Weekdays this person never shoots.
  unavailable_weekdays: string;
};

const WEEKDAYS: Array<{ n: number; label: string }> = [
  { n: 1, label: "Mon" },
  { n: 2, label: "Tue" },
  { n: 3, label: "Wed" },
  { n: 4, label: "Thu" },
  { n: 5, label: "Fri" },
];

function daysOff(v: Videographer): number[] {
  return (v.unavailable_weekdays || "")
    .split(",")
    .map((p) => p.trim())
    .filter((p) => p !== "")
    .map(Number)
    .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
}

type BasecampPerson = {
  id: number;
  name: string;
  email: string;
  isClient: boolean;
  mentionable: boolean;
};

type OpenExtraRequest = {
  id: string;
  windowStart: string;
  windowEnd: string;
  bcCardAt: string | null;
  emailSentAt: string | null;
  kind: "extra" | "first";
};

type ReachoutChannel =
  | "email"
  | "basecamp_card"
  | "basecamp_comment"
  | "basecamp_message"
  | "sms";

const REACHOUT_LABEL: Record<ReachoutChannel, string> = {
  email: "Email",
  basecamp_card: "Basecamp card",
  basecamp_comment: "Basecamp follow-up",
  basecamp_message: "Basecamp message",
  sms: "Text",
};

type Reachout = {
  id: string;
  client_id: string;
  client_name: string;
  channel: ReachoutChannel;
  window_start: string | null;
  ymd: string;
  detail: string | null;
};

function monthLabel(month: string) {
  return new Date(month + "-01T12:00:00Z").toLocaleDateString("en-US", {
    month: "short", year: "numeric", timeZone: "UTC",
  });
}

type Row = {
  tracker: {
    cycles: Array<{ month: string; state: string; date?: string }>;
    options: Array<{ month: string; start: string; end: string }>;
    outstanding: string;
    basecampBooked: boolean;
    warning: boolean;
    reason: string;
  };
  client: Client;
  window: { start: string; end: string } | null;
  // What to display: the hand-set status if there is one, else the real one.
  status: CycleStatus;
  // What the cadence engine actually computes, kept so an override never hides
  // the truth: it still shows in the row hint and on the edit control.
  realStatus: CycleStatus;
  overridden: boolean;
  existingSend: { id: string; sendDate: string; status: string } | null;
  currentReminderCount: number;
  lastEmailSent: string | null;
  lastWindowEmailed: string | null;
  // Last contact on any channel. `lastEmailSent` above covers email only, so it
  // reads "Never" for a client who has only ever been chased on Basecamp.
  lastReachout: { channel: ReachoutChannel; ymd: string; detail: string | null } | null;
  // Outreach for the window in front of them, counted across all channels.
  // `currentReminderCount` is the email-only version of this.
  currentReachoutCount: number;
  currentReachoutLast: { channel: ReachoutChannel; ymd: string } | null;
  openExtraRequest: OpenExtraRequest | null;
  lastText?: { line: string; detail: string };
  shoots?: {
    had: number;
    upcoming: { date: string; time: string; status: string } | null;
  };
};

// Has this client been contacted about the window they are currently in?
// Falls back to the email count so rows still read correctly for outreach that
// predates the reach-out log.
function outreachCount(r: Row): number {
  return Math.max(r.currentReachoutCount || 0, r.currentReminderCount || 0);
}

type ProductionStatus = "requested" | "planned" | "scheduled" | "sent";
type ProductionTab = "clients" | "bookings" | "activity";
type BookingFilter = "past" | "requested" | "upcoming" | "done" | "cancelled";

// The "Log a production" form: a production that was arranged over the phone or
// in another booking system, recorded after the fact.
type LogForm = {
  clientId: string;
  date: string;
  time: string;
  duration: "half" | "full";
  status: "requested" | "scheduled" | "sent";
  note: string;
  cadenceWindowStart: string;
  notifyClient: boolean;
  notifyTeam: boolean;
  advanceAnchor: boolean;
};

type Production = {
  id: string;
  client_name: string;
  send_date: string;
  send_time: string;
  duration: string;
  status: ProductionStatus;
  account_manager: string;
  videographer: string;
  created_at: string;
  cancelled_at: string | null;
  cadence_window_start: string | null;
};

// Which client fields can be edited inline, and how each maps to the PATCH body.
type Field =
  | "name"
  | "contact_name"
  | "contact_email"
  | "contact_phone"
  | "account_manager"
  | "active"
  | "color_week"
  | "production_cadence"
  | "last_production_date"
  | "status_override"
  | "basecamp_project_id"
  | "videographer_id";

const PATCH_KEY: Record<Field, string> = {
  name: "name",
  contact_name: "contactName",
  contact_email: "contactEmail",
  contact_phone: "contactPhone",
  account_manager: "accountManager",
  active: "active",
  color_week: "colorWeek",
  production_cadence: "productionCadence",
  last_production_date: "lastProductionDate",
  status_override: "statusOverride",
  basecamp_project_id: "basecampProjectId",
  videographer_id: "videographerId",
};

const COLOR_OPTIONS = [
  { value: "", label: "Not set" },
  { value: "purple", label: "Purple" },
  { value: "red", label: "Red" },
  { value: "blue", label: "Blue" },
  { value: "green", label: "Green" },
];
const CADENCE_OPTIONS = [
  { value: "", label: "Not set" },
  { value: "monthly", label: "Monthly" },
  { value: "bi_monthly", label: "Bi-Monthly" },
  { value: "quarterly", label: "Quarterly" },
];
const ACTIVE_OPTIONS = [
  { value: "1", label: "Yes" },
  { value: "0", label: "No" },
];
const ACCOUNT_MANAGER_OPTIONS = [
  { value: "", label: "Not set" },
  { value: "Kyle", label: "Kyle" },
  { value: "Cassidy", label: "Cassidy" },
  { value: "Luis", label: "Luis" },
];

// The desk answers three things: who still needs a shoot, when it is, and how
// many they have already done. These buckets are those questions, not the
// cadence engine's full status list.
type StatusFilter = "review" | "all" | "need" | "asked" | "booked";
type ViewBucket = "need" | "asked" | "booked" | "ok";

function viewBucket(r: Row): ViewBucket {
  if (r.existingSend || r.tracker.basecampBooked) return "booked";
  if (r.tracker.outstanding || !r.client.last_production_date) return "need";
  if (r.status === "requested" || r.status === "due") return "need";
  if (!r.window) return "need";
  if (r.status === "outreach_sent" || outreachCount(r) > 0) return "asked";
  return "ok";
}

// One ladder of words, used everywhere on the page: Needs a shoot, Asked,
// Confirm date, Booked, Up to date. "Confirm date" means the client picked a
// date and it is waiting on us.
function waitingOnUs(r: Row): boolean {
  return r.existingSend?.status === "requested" || (!r.existingSend && r.status === "requested");
}

function needLabel(r: Row): string {
  if (waitingOnUs(r)) return "Confirm date";
  if (r.existingSend || r.tracker.basecampBooked) return "Booked";
  if (r.tracker.warning) return "Review";
  if (r.tracker.outstanding || !r.client.last_production_date) return "Needs a shoot";
  if (r.status === "due" || !r.window) return "Needs a shoot";
  if (r.status === "outreach_sent" || outreachCount(r) > 0) return "Asked";
  return "Up to date";
}

function needTone(r: Row): string {
  if (waitingOnUs(r)) return "is-warn";
  const bucket = viewBucket(r);
  if (bucket === "need") return "is-bad";
  if (bucket === "asked") return "is-warn";
  if (bucket === "booked") return "is-good";
  return "is-quiet";
}

const TONE: Record<CycleStatus, string> = {
  not_configured: "is-quiet",
  inactive: "is-quiet",
  not_due: "is-quiet",
  due: "is-bad",
  // Warn, not good: they were asked and still have not booked, which is the
  // same tone the automatic version of this state already uses.
  outreach_sent: "is-warn",
  requested: "is-warn",
  scheduled: "is-good",
  sent: "is-good",
};

const DOW_LETTER = ["M", "T", "W", "T", "F"];
const MONTH_SHORT = [
  "JAN", "FEB", "MAR", "APR", "MAY", "JUN",
  "JUL", "AUG", "SEP", "OCT", "NOV", "DEC",
];

function ymdAdd(ymd: string, n: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
function dayNumber(ymd: string): number {
  return Number(ymd.split("-")[2]);
}
function monthOf(ymd: string): string {
  return MONTH_SHORT[Number(ymd.split("-")[1]) - 1] || "";
}
function daysApart(from: string, to: string): number {
  const at = (v: string) => {
    const [y, m, d] = v.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((at(to) - at(from)) / 86400000);
}

// Mon to Fri of the window, in order.
function windowDays(w: { start: string; end: string }): string[] {
  const out: string[] = [];
  for (let i = 0; i <= daysApart(w.start, w.end); i++) out.push(ymdAdd(w.start, i));
  return out;
}

// The line under the strip. Says the one thing worth knowing about timing.
function whenLabel(w: { start: string; end: string }, todayYmd: string): string {
  if (!todayYmd) return `${dayNumber(w.start)} to ${dayNumber(w.end)}`;
  const lead = daysApart(todayYmd, w.start);
  if (lead > 0) return `opens in ${lead} day${lead === 1 ? "" : "s"}`;
  if (w.end < todayYmd) return "window closed";
  const left = daysApart(todayYmd, w.end) + 1;
  return `${left} day${left === 1 ? "" : "s"} left to book`;
}

function fmtDate(ymd: string | null): string {
  if (!ymd) return "—";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return ymd;
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

function fmtWhen(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

function whenCopy(r: Row, todayYmd: string): { title: string; sub: string } {
  const booked = r.existingSend?.sendDate || r.shoots?.upcoming?.date || "";
  const bookedTime = r.shoots?.upcoming?.time || "";
  if (booked) {
    return {
      title: fmtWhen(booked),
      sub: bookedTime ? fmtTime(bookedTime) : "Booked",
    };
  }
  if (r.window) {
    return { title: fmtWindow(r.window), sub: whenLabel(r.window, todayYmd) };
  }
  if (r.client.last_production_date) {
    return { title: "No date set", sub: `Last ${fmtDate(r.client.last_production_date)}` };
  }
  return { title: "No date set", sub: "Never shot" };
}

function shootCount(r: Row): number {
  return r.shoots?.had ?? 0;
}

const BUCKET_ORDER: Record<ViewBucket, number> = {
  need: 0,
  asked: 1,
  booked: 2,
  ok: 3,
};

// Status detail that used to live on a native `title` tooltip. Those hover
// notes painted over the calendar because the pill itself had overflowed left
// onto the strip. Keep the copy in the row, wrapping in the action column.
function rowHint(r: Row, paused: boolean): string | null {
  const parts: string[] = [];
  if (r.overridden) {
    parts.push(
      `Set by hand to "${STATUS_LABEL[r.status]}". Actual status is "${STATUS_LABEL[r.realStatus]}". ${
        HANDLED.includes(r.status)
          ? "Outreach is stopped while this is set."
          : "Outreach continues."
      } Set it back to Automatic under More.`
    );
  } else if (!r.existingSend && outreachCount(r) > 0) {
    const last = r.currentReachoutLast
      ? `, last on ${fmtDate(r.currentReachoutLast.ymd)} by ${REACHOUT_LABEL[r.currentReachoutLast.channel].toLowerCase()}`
      : r.lastEmailSent
        ? `, last on ${fmtDate(r.lastEmailSent)}`
        : "";
    parts.push(
      `Outreach sent ${outreachCount(r)} time${outreachCount(r) === 1 ? "" : "s"}${last}. ${STATUS_LABEL[r.status]}. Waiting on them to book.`
    );
  }
  if (paused) {
    parts.push(
      "Outreach is paused by hand. This client gets no emails and no Basecamp nudges until it is switched back on."
    );
  }
  return parts.length ? parts.join(" ") : null;
}

function fmtWindow(w: { start: string; end: string } | null): string {
  if (!w) return "—";
  const short = (ymd: string) => {
    const [y, m, d] = ymd.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    });
  };
  return `${short(w.start)} – ${short(w.end)}`;
}

function colorLabel(c: ColorWeek): string {
  return c ? c[0].toUpperCase() + c.slice(1) : "—";
}

function fmtTime(hhmm: string): string {
  if (!hhmm) return "—";
  const [hourText, minute = "00"] = hhmm.split(":");
  const hour = Number(hourText);
  return `${hour % 12 || 12}:${minute} ${hour >= 12 ? "PM" : "AM"}`;
}

export default function ProductionPage() {
  const router = useRouter();
  const [rows, setRows] = useState<Row[]>([]);
  const [productions, setProductions] = useState<Production[]>([]);
  const [reachouts, setReachouts] = useState<Reachout[]>([]);
  // Basecamp rosters, fetched per client the first time its picker is opened.
  // Not loaded up front: it is one API call per project and most rows are never
  // expanded.
  const [people, setPeople] = useState<
    Record<string, { loading: boolean; people: BasecampPerson[]; reason?: string }>
  >({});
  const [tab, setTab] = useState<ProductionTab>("clients");
  const [bookingFilter, setBookingFilter] = useState<BookingFilter>("requested");
  const [search, setSearch] = useState("");
  // The right-hand panel for one client's details or the admin settings. The
  // schedule, invite and test-text forms open their own panels.
  const [panel, setPanel] = useState<
    { kind: "client"; id: string } | { kind: "settings" } | null
  >(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [linkMessage, setLinkMessage] = useState<Record<string, string>>({});
  const [showInactive, setShowInactive] = useState(true);
  const [colorFilter, setColorFilter] = useState<ColorWeek | "all">("all");
  // The server's business date. Used to mark the window strip, so "today" is
  // Pacific rather than whatever the viewer's machine says.
  const [today, setToday] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("need");

  // Per-cell inline editing.
  const [edit, setEdit] = useState<{ id: string; field: Field } | null>(null);
  const [val, setVal] = useState("");
  const skipCommit = useRef(false);

  const [bc, setBc] = useState<{
    configured: boolean;
    connected: boolean;
    // Whose Basecamp login the background jobs act as. Should be the mascot
    // account, never a real person's.
    identity: { name: string; email: string } | null;
    personalLoginInUse: { person: string; name: string } | null;
  } | null>(null);
  const [ghl, setGhl] = useState<{
    configured: boolean;
    connected: boolean;
    lastError: string;
  } | null>(null);
  const [videographers, setVideographers] = useState<Videographer[]>([]);
  const [isAdmin, setIsAdmin] = useState(false);

  // "Log a production" form, for productions booked outside the app.
  const [logging, setLogging] = useState<LogForm | null>(null);
  const [logSaving, setLogSaving] = useState(false);
  const [logError, setLogError] = useState("");
  const [logAvailability, setLogAvailability] = useState<{
    blockedHalfSlots: string[];
    fullDayBlocked: boolean;
    message: string | null;
  } | null>(null);
  const [scheduleSyncing, setScheduleSyncing] = useState(false);
  const [scheduleSyncMessage, setScheduleSyncMessage] = useState("");
  const [scheduleSyncError, setScheduleSyncError] = useState(false);

  // "Ask to schedule" / first-invite form (row or First productions list).
  const [extraAsk, setExtraAsk] = useState<{
    clientId: string;
    windowStart: string;
    windowEnd: string;
    note: string;
    kind: "extra" | "first";
    colorWeek: ColorWeek;
    productionCadence: Cadence;
  } | null>(null);
  const [extraAskSaving, setExtraAskSaving] = useState(false);
  const [extraAskError, setExtraAskError] = useState("");
  const [extraAskBusyId, setExtraAskBusyId] = useState("");

  // Separate: open a booking window and copy the link — no email / Basecamp.
  const [manual, setManual] = useState<{
    clientId: string;
    windowStart: string;
    windowEnd: string;
  } | null>(null);
  const [manualSaving, setManualSaving] = useState(false);
  const [manualError, setManualError] = useState("");
  const [manualLink, setManualLink] = useState("");

  // One sample scheduling text to a number typed by hand. Never a client.
  const [sampleOpen, setSampleOpen] = useState(false);
  const [samplePhone, setSamplePhone] = useState("");
  const [sampleName, setSampleName] = useState("");
  const [sampleEmail, setSampleEmail] = useState("");
  const [sampleOmitLink, setSampleOmitLink] = useState(false);
  const [sampleSaving, setSampleSaving] = useState(false);
  const [sampleError, setSampleError] = useState("");
  const [sampleSent, setSampleSent] = useState("");
  const [sampleDiag, setSampleDiag] = useState<SmsDiag | null>(null);
  const [sampleOutcome, setSampleOutcome] = useState<SmsOutcome | null>(null);

  function defaultWindowDates() {
    const window = nextMondayFriday();
    return { windowStart: window.start, windowEnd: window.end };
  }

  function openSampleText() {
    setPanel(null);
    setLogging(null);
    setExtraAsk(null);
    setManual(null);
    setSampleError("");
    setSampleSent("");
    setSampleOutcome(null);
    setSampleOpen(true);
    setSampleDiag(null);
    fetch("/api/production/sms-sample")
      .then((res) => res.json().catch(() => ({})))
      .then((data) => setSampleDiag(data))
      .catch(() =>
        setSampleDiag({
          enabled: false,
          configuredLocationId: "",
          configured: null,
          candidates: [],
          error: "Could not load GoHighLevel locations.",
        })
      );
  }

  async function submitSampleText(e: FormEvent) {
    e.preventDefault();
    const phone = samplePhone.trim();
    if (!phone) {
      setSampleError("Enter a phone number.");
      return;
    }
    setSampleSaving(true);
    setSampleError("");
    setSampleSent("");
    setSampleOutcome(null);
    const res = await fetch("/api/production/sms-sample", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        phone,
        contactName: sampleName.trim(),
        email: sampleEmail.trim(),
        includeLink: !sampleOmitLink,
      }),
    });
    const data = await res.json().catch(() => ({}));
    setSampleSaving(false);
    setSampleOutcome(data);
    if (!res.ok || data.status !== "sent") {
      setSampleError(data.error || "Text was not sent.");
      return;
    }
    setSampleSent(data.message || `Accepted for ${data.phone}.`);
  }

  function openManualSchedule(clientId = "") {
    setPanel(null);
    setLogging(null);
    setSampleOpen(false);
    setExtraAsk(null);
    setManualError("");
    setManualLink("");
    const dates = defaultWindowDates();
    setManual({
      clientId,
      windowStart: dates.windowStart,
      windowEnd: dates.windowEnd,
    });
  }

  async function submitManualSchedule(e: FormEvent) {
    e.preventDefault();
    if (!manual) return;
    if (!manual.clientId) {
      setManualError("Pick a client.");
      return;
    }
    if (!manual.windowStart || !manual.windowEnd) {
      setManualError("Pick a start and end date.");
      return;
    }
    if (manual.windowEnd < manual.windowStart) {
      setManualError("The end date is before the start date.");
      return;
    }
    setManualSaving(true);
    setManualError("");
    setManualLink("");
    const res = await fetch("/api/production/extra-request", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        clientId: manual.clientId,
        windowStart: manual.windowStart,
        windowEnd: manual.windowEnd,
        note: "",
        sendOutreach: false,
      }),
    });
    setManualSaving(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setManualError(data.error || "Could not open the scheduling window.");
      return;
    }
    const data = await res.json().catch(() => ({}));
    const scheduleUrl =
      typeof data.scheduleUrl === "string" && data.scheduleUrl
        ? data.scheduleUrl
        : "";
    const url =
      scheduleUrl ||
      (await (async () => {
        const tokenRes = await fetch(
          `/api/revenue/clients/${manual.clientId}/schedule-token`
        );
        if (!tokenRes.ok) return "";
        const tokenData = await tokenRes.json();
        return tokenData.token
          ? `${window.location.origin}/schedule/${tokenData.token}`
          : "";
      })());
    if (!url) {
      setManualError("Window opened, but the scheduling link could not be built.");
      load({ silent: true });
      return;
    }
    setManualLink(url);
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      // Link is shown in the form for manual copy.
    }
    load({ silent: true });
  }

  function openLog(clientId = "") {
    setPanel(null);
    setManual(null);
    setSampleOpen(false);
    setExtraAsk(null);
    setLogError("");
    const row = clientId ? rows.find((r) => r.client.id === clientId) : undefined;
    setLogging({
      clientId,
      // Opening from a client's row prefills their current window, which is the
      // date wanted almost every time. Opening the blank form leaves it empty.
      date: row?.tracker.outstanding && row.tracker.outstanding < today ? today : row?.window?.start || "",
      time: "09:00",
      duration: "half",
      status: "scheduled",
      note: "",
      cadenceWindowStart: "",
      notifyClient: false,
      notifyTeam: false,
      advanceAnchor: true,
    });
  }

  // Picking a client prefills the date with their current window, which is what
  // you want almost every time. Backfilling a past production means changing it.
  function chooseLogClient(clientId: string) {
    if (!logging) return;
    const row = rows.find((r) => r.client.id === clientId);
    setLogging({
      ...logging,
      clientId,
      date: logging.date || (row?.tracker.outstanding && row.tracker.outstanding < today ? today : row?.window?.start || ""),
      cadenceWindowStart: "",
    });
  }

  function selectedCycle(form: LogForm) {
    if (form.cadenceWindowStart) return form.cadenceWindowStart;
    const row = rows.find((r) => r.client.id === form.clientId);
    if (!row?.window) return "extra";
    const options = row.tracker.options;
    if (isAdmin && form.date && form.date.slice(0, 7) < options[0]?.month) return "custom";
    const inWeek = options.find(w => form.date >= w.start && form.date <= w.end);
    const sameMonth = options.find(w => w.month === form.date.slice(0, 7));
    const covered = row.tracker.cycles.some(w =>
      w.month === sameMonth?.month && ["Booked", "Completed", "Pending confirmation", "Booked in Basecamp"].includes(w.state)
    );
    return inWeek?.start || (!covered && sameMonth?.start) || row.tracker.outstanding || row.window.start;
  }

  async function submitLog(e: FormEvent) {
    e.preventDefault();
    if (!logging) return;
    const cycle = selectedCycle(logging);
    const extra = cycle === "extra";
    if (!logging.clientId) { setLogError("Pick a client."); return; }
    if (!logging.date) { setLogError("Pick the production date."); return; }
    if (extra && !isWeekdayYmd(logging.date)) {
      setLogError(WEEKDAY_ONLY_ERROR);
      return;
    }
    setLogSaving(true);
    setLogError("");
    const res = await fetch("/api/production", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        clientId: logging.clientId,
        date: logging.date,
        time: logging.time,
        duration: logging.duration,
        status: logging.status,
        note: logging.note,
        outOfCycle: extra,
        explicitExtra: extra,
        cadenceWindowStart: extra ? undefined : cycle,
        notifyClient: logging.notifyClient,
        notifyTeam: logging.notifyTeam,
        // Only meaningful on a completed production; the server ignores it
        // otherwise, but don't send a misleading true. Out-of-cycle never
        // advances the anchor, regardless of what the checkbox says.
        advanceAnchor:
          !extra && logging.status === "sent" && logging.advanceAnchor,
      }),
    });
    setLogSaving(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setLogError(data.error || "Could not log the production.");
      return;
    }
    setLogging(null);
    load({ silent: true });
  }

  function openExtraAsk(clientId: string, kind: "extra" | "first" = "extra") {
    setPanel(null);
    setSampleOpen(false);
    setManual(null);
    setLogging(null);
    setExtraAskError("");
    const row = rows.find((r) => r.client.id === clientId);
    const dates = defaultWindowDates();
    const fromWindow = kind === "first" ? row?.window : null;
    setExtraAsk({
      clientId,
      windowStart: fromWindow?.start || dates.windowStart,
      windowEnd: fromWindow?.end || dates.windowEnd,
      note: "",
      kind,
      colorWeek: row?.client.color_week || "",
      productionCadence: row?.client.production_cadence || "",
    });
  }

  async function submitExtraAsk(e: FormEvent, sendOutreach = false) {
    e.preventDefault();
    if (!extraAsk) return;
    if (!extraAsk.windowStart || !extraAsk.windowEnd) {
      setExtraAskError("Pick a start and end date.");
      return;
    }
    if (extraAsk.kind === "first" && (!extraAsk.colorWeek || !extraAsk.productionCadence)) {
      setExtraAskError("Set a color week and cadence so the schedule continues after this first shoot.");
      return;
    }
    const clientId = extraAsk.clientId;
    setExtraAskSaving(true);
    setExtraAskError("");
    const url =
      extraAsk.kind === "first"
        ? "/api/production/first-invite"
        : "/api/production/extra-request";
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        clientId: extraAsk.clientId,
        windowStart: extraAsk.windowStart,
        windowEnd: extraAsk.windowEnd,
        note: extraAsk.note,
        sendOutreach,
        ...(extraAsk.kind === "first"
          ? {
              colorWeek: extraAsk.colorWeek,
              productionCadence: extraAsk.productionCadence,
            }
          : {}),
      }),
    });
    setExtraAskSaving(false);
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setExtraAskError(data.error || "Could not open the scheduling window.");
      return;
    }
    const data = await res.json().catch(() => ({}));
    setExtraAsk(null);
    const scheduleUrl =
      typeof data.scheduleUrl === "string" && data.scheduleUrl
        ? data.scheduleUrl
        : "";
    if (scheduleUrl) {
      try {
        await navigator.clipboard.writeText(scheduleUrl);
        setLinkMessage((m) => ({
          ...m,
          [clientId]: sendOutreach
            ? "Sent — link copied"
            : "Window open — link copied",
        }));
      } catch {
        setLinkMessage((m) => ({ ...m, [clientId]: scheduleUrl }));
      }
    } else {
      await copyLink(clientId);
    }
    load({ silent: true });
  }

  async function resendExtraAsk(id: string) {
    setExtraAskBusyId(id);
    await fetch(`/api/production/extra-request/${id}`, { method: "POST" });
    setExtraAskBusyId("");
    load({ silent: true });
  }

  async function cancelExtraAsk(id: string) {
    if (!confirm("Cancel this scheduling request? The client's link will no longer offer this window.")) return;
    setExtraAskBusyId(id);
    await fetch(`/api/production/extra-request/${id}`, { method: "DELETE" });
    setExtraAskBusyId("");
    load({ silent: true });
  }

  async function addVideographer() {
    const name = (prompt("Videographer name") || "").trim();
    if (!name) return;
    const res = await fetch("/api/videographers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    if (res.ok) load({ silent: true });
  }

  async function loadBc() {
    const res = await fetch("/api/basecamp/status");
    if (res.ok) setBc(await res.json());
  }
  async function loadGhl() {
    const res = await fetch("/api/ghl/status");
    if (res.ok) setGhl(await res.json());
  }
  async function disconnectBc() {
    await fetch("/api/basecamp/status", { method: "DELETE" });
    loadBc();
  }
  const [matchMsg, setMatchMsg] = useState("");
  // Held between the preview call and the apply call so importing new clients is
  // never a surprise — you see the counts and names first.
  const [importPreview, setImportPreview] = useState<{
    linked: Array<{ client: string; project: string }>;
    created: Array<{ client: string; project: string }>;
    ambiguous: Array<{ client: string; options: string[] }>;
    noProject: string[];
    skippedInternal: string[];
  } | null>(null);

  async function runMatch(opts: { createMissing: boolean; dryRun: boolean }) {
    setMatchMsg(
      opts.dryRun ? "Checking Basecamp..." : "Matching clients to Basecamp projects..."
    );
    const res = await fetch("/api/basecamp/automatch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(opts),
    });
    if (!res.ok) {
      setMatchMsg("Could not reach Basecamp. Is it still connected?");
      return;
    }
    const d = await res.json();
    if (opts.dryRun) {
      setImportPreview(d);
      setMatchMsg("");
      return;
    }
    setImportPreview(null);
    setMatchMsg(
      `Linked ${d.linked.length}${d.created.length ? `, created ${d.created.length}` : ""}. ` +
        (d.noProject.length ? `No project found for: ${d.noProject.join(", ")}.` : "All set.")
    );
    load({ silent: true });
  }

  // Cancelling hands the cadence window back, so the client goes straight back
  // to needing a production. Reversible, which is why there is no confirm.
  async function setCancelled(id: string, cancelled: boolean) {
    const res = await fetch(`/api/calendar/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ cancelled }),
    });
    if (!res.ok) {
      setError(cancelled ? "Could not cancel that production." : "Could not restore it.");
      return;
    }
    load({ silent: true });
  }

  // For rows that should never have existed, like a test booking.
  async function removeProduction(id: string, clientName: string) {
    if (!confirm(`Delete the ${clientName} production for good? This cannot be undone. Cancel it instead if you want to keep the record.`)) {
      return;
    }
    const res = await fetch(`/api/calendar/${id}`, { method: "DELETE" });
    if (!res.ok) {
      setError("Could not delete that production.");
      return;
    }
    load({ silent: true });
  }

  const autoMatch = () => runMatch({ createMissing: false, dryRun: false });

  // silent = true skips the loading state so an inline edit or toggle
  // doesn't blank the whole table out and jump the page back to the top.
  async function load(opts?: { silent?: boolean }) {
    if (!opts?.silent) setLoading(true);
    const res = await fetch("/api/production");
    if (res.status === 401) {
      router.push("/login");
      return;
    }
    if (!res.ok) {
      setError("Failed to load.");
      setLoading(false);
      return;
    }
    const data = await res.json();
    setRows(data.clients || []);
    setProductions(data.productions || []);
    setVideographers(data.videographers || []);
    setReachouts(data.reachouts || []);
    if (data.today) setToday(data.today);
    setLoading(false);
  }

  useEffect(() => {
    load();
    fetch("/api/auth")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        const admin = data?.role === "admin";
        setIsAdmin(admin);
        if (admin) {
          loadBc();
          loadGhl();
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!logging?.clientId || !logging.date) {
      setLogAvailability(null);
      return;
    }
    let cancelled = false;
    const params = new URLSearchParams({
      clientId: logging.clientId,
      date: logging.date,
    });
    fetch(`/api/production/schedule-availability?${params}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled) setLogAvailability(data);
      })
      .catch(() => {
        if (!cancelled) {
          setLogAvailability({
            blockedHalfSlots: ["09:00", "10:00", "11:00", "12:00", "13:00"],
            fullDayBlocked: true,
            message:
              "Couldn't reach Basecamp, so this videographer's schedule wasn't checked. Nothing was booked. Reconnect the King Kashflow service account and try again.",
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [logging?.clientId, logging?.date]);

  async function syncProductionSchedule() {
    setScheduleSyncing(true);
    setScheduleSyncMessage("");
    setScheduleSyncError(false);
    try {
      const res = await fetch("/api/admin/production-schedule", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) {
        setScheduleSyncError(true);
        setScheduleSyncMessage(
          data.error || "Couldn't add shoots to the Basecamp schedule."
        );
        return;
      }
      const created = Number(data.created) || 0;
      setScheduleSyncMessage(
        created
          ? `Added ${created} production${created === 1 ? "" : "s"} to the Basecamp schedule.`
          : "Every upcoming production is already on the Basecamp schedule."
      );
    } catch {
      setScheduleSyncError(true);
      setScheduleSyncMessage(
        "Couldn't reach Basecamp. Reconnect the King Kashflow service account and try again."
      );
    } finally {
      setScheduleSyncing(false);
    }
  }

  function beginEdit(id: string, field: Field, current: string) {
    setError("");
    setEdit({ id, field });
    setVal(current);
  }

  function cancelEdit() {
    skipCommit.current = true;
    setEdit(null);
  }

  async function commit(override?: string) {
    if (skipCommit.current) {
      skipCommit.current = false;
      return;
    }
    if (!edit) return;
    const { id, field } = edit;
    const raw = override !== undefined ? override : val;
    setEdit(null);

    let value: string | boolean | null = raw;
    if (field === "active") value = raw === "1";
    else if (field === "last_production_date") value = raw || null;

    const res = await fetch(`/api/revenue/clients/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ [PATCH_KEY[field]]: value }),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "Could not save that change.");
      return;
    }
    load({ silent: true });
  }

  async function loadPeople(clientId: string) {
    if (people[clientId]?.loading || people[clientId]?.people.length) return;
    setPeople((m) => ({ ...m, [clientId]: { loading: true, people: [] } }));
    const res = await fetch(`/api/revenue/clients/${clientId}/basecamp-people`);
    if (!res.ok) {
      setPeople((m) => ({
        ...m,
        [clientId]: { loading: false, people: [], reason: "Could not load the project roster." },
      }));
      return;
    }
    const data = await res.json();
    setPeople((m) => ({
      ...m,
      [clientId]: { loading: false, people: data.people || [], reason: data.reason },
    }));
  }

  // Picking a person writes all three fields at once: the id we match on, plus
  // the name and email so every existing surface that reads them stays correct.
  async function pickContact(clientId: string, person: BasecampPerson | null) {
    const res = await fetch(`/api/revenue/clients/${clientId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        person
          ? {
              basecampContactId: person.id,
              contactName: person.name,
              // A masked Basecamp address is not an inbox. Leave a real email
              // already on the client alone instead of writing the mask.
              ...(usableEmail(person.email)
                ? { contactEmail: usableEmail(person.email) }
                : {}),
            }
          : { basecampContactId: 0 }
      ),
    });
    if (!res.ok) {
      setError("Could not set the contact.");
      return;
    }
    load({ silent: true });
  }

  // A standing day off for a videographer, applied to every client assigned to
  // them. Beats re-entering the same date as a blackout on each client forever.
  async function setDaysOff(videographerId: string, days: number[]) {
    const res = await fetch(`/api/videographers/${videographerId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ unavailableWeekdays: days }),
    });
    if (!res.ok) {
      setError("Could not change that videographer's availability.");
      return;
    }
    load({ silent: true });
  }

  async function setOutreachPaused(clientId: string, paused: boolean) {
    const res = await fetch(`/api/revenue/clients/${clientId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ outreachPaused: paused }),
    });
    if (!res.ok) {
      setError("Could not change the outreach setting.");
      return;
    }
    load({ silent: true });
  }

  async function setEnrolled(clientId: string, enrolled: boolean) {
    const res = await fetch(`/api/revenue/clients/${clientId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ productionEnrolled: enrolled }),
    });
    if (!res.ok) {
      setError("Could not update production status.");
      return;
    }
    load({ silent: true });
  }

  async function copyLink(clientId: string) {
    const res = await fetch(`/api/revenue/clients/${clientId}/schedule-token`);
    if (!res.ok) {
      setLinkMessage((m) => ({ ...m, [clientId]: "Could not get link." }));
      return;
    }
    const data = await res.json();
    const url = `${window.location.origin}/schedule/${data.token}`;
    try {
      await navigator.clipboard.writeText(url);
      setLinkMessage((m) => ({ ...m, [clientId]: "Copied!" }));
    } catch {
      setLinkMessage((m) => ({ ...m, [clientId]: url }));
    }
  }

  const enrolled = useMemo(() => rows.filter((r) => r.client.production_enrolled), [rows]);
  const removed = useMemo(() => rows.filter((r) => !r.client.production_enrolled), [rows]);
  const visible = useMemo(
    () =>
      enrolled
        .filter((r) => (showInactive ? true : r.client.active))
        .filter((r) => (colorFilter === "all" ? true : r.client.color_week === colorFilter))
        .filter((r) => (statusFilter === "review" ? r.tracker.warning : statusFilter === "all" || viewBucket(r) === statusFilter))
        .filter((r) =>
          search.trim()
            ? r.client.name.toLowerCase().includes(search.trim().toLowerCase())
            : true
        )
        .slice()
        .sort((a, b) => {
          // "Asked" reads most-chased first: the question there is who to chase
          // next, and the tally is what answers it.
          if (statusFilter === "asked") {
            const d = outreachCount(b) - outreachCount(a);
            if (d !== 0) return d;
          }
          const d = BUCKET_ORDER[viewBucket(a)] - BUCKET_ORDER[viewBucket(b)];
          if (d !== 0) return d;
          const aw = a.existingSend?.sendDate || a.window?.start || "9999-99-99";
          const bw = b.existingSend?.sendDate || b.window?.start || "9999-99-99";
          return aw === bw
            ? a.client.name.localeCompare(b.client.name)
            : aw.localeCompare(bw);
        }),
    [enrolled, showInactive, colorFilter, statusFilter, search]
  );

  const counts = useMemo(() => {
    const base = { need: 0, asked: 0, booked: 0 };
    for (const r of enrolled) {
      if (!showInactive && !r.client.active) continue;
      const bucket = viewBucket(r);
      if (bucket === "ok") continue;
      base[bucket]++;
    }
    return base;
  }, [enrolled, showInactive]);
  const liveProductions = useMemo(
    () => productions.filter((production) => !production.cancelled_at),
    [productions]
  );
  const cancelledProductions = useMemo(
    () => productions.filter((production) => production.cancelled_at),
    [productions]
  );
  const pastProductions = liveProductions.filter(p => p.status !== "sent" && p.send_date < today);
  const requestedProductions = useMemo(
    () => liveProductions.filter((production) => production.status === "requested" && production.send_date >= today),
    [liveProductions, today]
  );
  const upcomingProductions = useMemo(
    () =>
      liveProductions.filter(
        (production) => production.status !== "requested" && production.status !== "sent" && production.send_date >= today
      ),
    [liveProductions, today]
  );
  const doneProductions = useMemo(
    () => liveProductions.filter((production) => production.status === "sent"),
    [liveProductions]
  );
  const visibleProductions =
    bookingFilter === "past" ? pastProductions : bookingFilter === "requested"
      ? requestedProductions
      : bookingFilter === "upcoming"
        ? upcomingProductions
        : bookingFilter === "done"
          ? doneProductions
          : cancelledProductions;

  // Every enrolled client can be booked. One without a colour week and cadence
  // has no window, so the form books it as an extra shoot.
  const schedulableClients = useMemo(
    () => enrolled.slice().sort((a, b) => a.client.name.localeCompare(b.client.name)),
    [enrolled]
  );
  // Manual windows don't need cadence set — the dates you pick are the window.
  const manualClients = useMemo(
    () =>
      enrolled
        .filter((r) => showInactive || r.client.active)
        .slice()
        .sort((a, b) => a.client.name.localeCompare(b.client.name)),
    [enrolled, showInactive]
  );
  const vidOptions = [
    { value: "", label: "Unassigned" },
    ...videographers.map((v) => ({ value: v.id, label: v.name })),
  ];
  const vidName = (id: string) => videographers.find((v) => v.id === id)?.name || "";

  function extraAskForm(clientId: string) {
    if (!extraAsk || extraAsk.clientId !== clientId) return null;
    const first = extraAsk.kind === "first";
    return (
      <form
        className="stack"
        style={{ gap: 10, maxWidth: 480 }}
        onSubmit={(e) => submitExtraAsk(e, true)}
      >
        <p className="muted" style={{ fontSize: 13, margin: 0 }}>
          {first
            ? "Color week, cadence, and booking dates. Sends the scheduling link."
            : "Booking dates, then Basecamp + email."}
        </p>
        {first ? (
          <div className="rev-form-grid">
            <div className="field">
              <label htmlFor={`first-color-${clientId}`}>Color week</label>
              <select
                id={`first-color-${clientId}`}
                className="select-clean"
                value={extraAsk.colorWeek}
                onChange={(e) =>
                  setExtraAsk({ ...extraAsk, colorWeek: e.target.value as ColorWeek })
                }
              >
                {COLOR_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor={`first-cadence-${clientId}`}>Cadence</label>
              <select
                id={`first-cadence-${clientId}`}
                className="select-clean"
                value={extraAsk.productionCadence}
                onChange={(e) =>
                  setExtraAsk({ ...extraAsk, productionCadence: e.target.value as Cadence })
                }
              >
                {CADENCE_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </div>
          </div>
        ) : null}
        <div className="rev-form-grid">
          <div className="field">
            <label htmlFor={`extra-start-${clientId}`}>Schedule from</label>
            <input
              id={`extra-start-${clientId}`}
              type="date"
              value={extraAsk.windowStart}
              onChange={(e) => setExtraAsk({ ...extraAsk, windowStart: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor={`extra-end-${clientId}`}>Schedule until</label>
            <input
              id={`extra-end-${clientId}`}
              type="date"
              value={extraAsk.windowEnd}
              onChange={(e) => setExtraAsk({ ...extraAsk, windowEnd: e.target.value })}
            />
          </div>
        </div>
        <div className="field">
          <label htmlFor={`extra-note-${clientId}`}>Note (optional)</label>
          <textarea
            id={`extra-note-${clientId}`}
            rows={2}
            value={extraAsk.note}
            onChange={(e) => setExtraAsk({ ...extraAsk, note: e.target.value })}
            placeholder={
              first
                ? "Anything personal to add — we'll still explain what a production day is."
                : "Anything to tell the client about why this one's extra."
            }
          />
        </div>
        {extraAskError ? <p className="error">{extraAskError}</p> : null}
        <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
          <button className="btn btn-sm" type="submit" disabled={extraAskSaving}>
            {extraAskSaving
              ? "Sending..."
              : first
                ? "Send first-production invite"
                : "Send Basecamp card + email"}
          </button>
          <button
            className="btn btn-ghost btn-sm"
            type="button"
            onClick={() => setExtraAsk(null)}
          >
            Cancel
          </button>
        </div>
      </form>
    );
  }

  // Renders a text/date/select input for the cell currently being edited.
  function editor(field: Field, type: "text" | "date" | "select", options?: { value: string; label: string }[]) {
    const commonKey = (e: React.KeyboardEvent) => {
      if (e.key === "Enter") commit();
      else if (e.key === "Escape") cancelEdit();
    };
    if (type === "select" && options) {
      return (
        <select
          autoFocus
          className="select-clean cell-input"
          value={val}
          onChange={(e) => {
            setVal(e.target.value);
            commit(e.target.value);
          }}
          onBlur={() => commit()}
          onKeyDown={commonKey}
        >
          {options.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
      );
    }
    return (
      <input
        autoFocus
        type={type}
        className="cell-input"
        value={val}
        onChange={(e) => setVal(e.target.value)}
        onBlur={() => commit()}
        onKeyDown={commonKey}
      />
    );
  }

  // A clickable, editable cell.
  // Same click-to-edit behaviour as the old table cells, in a span so it works
  // inside the bands. Non-admins get plain text, never an editable affordance.
  function editableField(
    r: Row,
    field: Field,
    type: "text" | "date" | "select",
    current: string,
    display: React.ReactNode,
    options?: { value: string; label: string }[]
  ) {
    if (!isAdmin) return display;
    const active = edit?.id === r.client.id && edit?.field === field;
    if (active) return <span className="cell-editing">{editor(field, type, options)}</span>;
    return (
      <span
        className="cell-clickable"
        title="Click to edit"
        role="button"
        tabIndex={0}
        onClick={() => beginEdit(r.client.id, field, current)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            beginEdit(r.client.id, field, current);
          }
        }}
      >
        {display}
      </span>
    );
  }

  const STATUS_CHIPS: Array<[StatusFilter, string, string]> = [
    ["need", "Needs a shoot", "Never shot, due now, waiting on us, or not set up."],
    ["asked", "Asked", "Contacted about this window and still no booking. Most chased first."],
    ["booked", "Booked", "A shoot is on the calendar."],
    ["review", "Review", "Check production coverage before outreach."],
    ["all", "All", "Every client in production."],
  ];
  const chipCount: Record<StatusFilter, number> = {
    review: enrolled.filter(r => (showInactive || r.client.active) && r.tracker.warning).length,
    need: counts.need,
    asked: counts.asked,
    booked: counts.booked,
    all: enrolled.filter((r) => showInactive || r.client.active).length,
  };

  const panelRow =
    panel?.kind === "client" ? rows.find((r) => r.client.id === panel.id) || null : null;
  const inviteRow = extraAsk ? rows.find((r) => r.client.id === extraAsk.clientId) || null : null;
  const logRow = logging?.clientId
    ? rows.find((r) => r.client.id === logging.clientId) || null
    : null;
  const logWindow = logRow?.window || null;
  const cycle = logging ? selectedCycle(logging) : "";
  const logExtra = cycle === "extra";
  const selected = logRow?.tracker.options.find(w => w.start === cycle);
  // Every booking path refuses weekends now, so warn before the server does.
  const logDateIsWeekend = Boolean(logging?.date) && !isWeekdayYmd(logging?.date || "");

  const bookingCounts: Record<BookingFilter, number> = {
    past: pastProductions.length,
    requested: requestedProductions.length,
    upcoming: upcomingProductions.length,
    done: doneProductions.length,
    cancelled: cancelledProductions.length,
  };

  function metaLine(c: Client): string {
    return [
      c.color_week ? `${colorLabel(c.color_week)} week` : "No colour week",
      c.production_cadence ? CADENCE_LABEL[c.production_cadence] : "No cadence",
      vidName(c.videographer_id) || "No videographer",
    ].join(" · ");
  }

  function pill(r: Row) {
    return (
      <span className={`pcon-pill ${r.overridden ? TONE[r.status] : needTone(r)}`}>
        {r.overridden ? `${STATUS_LABEL[r.status]} (set)` : needLabel(r)}
      </span>
    );
  }

  function windowStrip(r: Row) {
    if (!r.window) return null;
    return (
      <div className="pcon-strip">
        <div className="pcon-mon">{monthOf(r.window.start)}</div>
        <div className="pcon-cells">
          {windowDays(r.window).map((d, i) => {
            const booked = r.existingSend?.sendDate === d;
            const past = Boolean(today) && d < today;
            const cls = booked ? "is-on" : past ? "is-gone" : "is-open";
            return (
              <div key={d} className={`pcon-cell ${cls}`} title={fmtDate(d)}>
                <span className="dow">{DOW_LETTER[i]}</span>
                <span className="dnum">{dayNumber(d)}</span>
              </div>
            );
          })}
        </div>
        <div className="pcon-when">{whenLabel(r.window, today)}</div>
      </div>
    );
  }

  // Which side panel is open. Each opener closes the others, so at most one of
  // these is set; the order here only matters if that ever slips.
  const panelOpen = Boolean(sampleOpen || manual || logging || extraAsk || panel);
  function closePanels() {
    setSampleOpen(false);
    setManual(null);
    setManualLink("");
    setLogging(null);
    setExtraAsk(null);
    setPanel(null);
  }

  // Book a date and Send a booking link are two ways to schedule. Admins can
  // switch between them in the same panel; the client carries over.
  // One question decides how to schedule: is there a date yet? Yes books it.
  // No sends the client a link to pick one, which for a client who has never
  // had a shoot is the first-production invite. Links are admin-only.
  function scheduleModeSwitch(mode: "book" | "link", clientId: string) {
    if (!isAdmin) return null;
    const firstTimer = Boolean(
      clientId && !rows.find((r) => r.client.id === clientId)?.client.last_production_date
    );
    return (
      <div className="field">
        <label>Do you have a date?</label>
        <div className="pd-seg pd-seg-full" role="group" aria-label="Do you have a date?">
          <button
            type="button"
            aria-pressed={mode === "book"}
            onClick={() => mode !== "book" && openLog(clientId)}
          >
            Yes, book it
          </button>
          <button
            type="button"
            aria-pressed={mode === "link"}
            onClick={() => {
              if (mode === "link") return;
              if (firstTimer) openExtraAsk(clientId, "first");
              else openManualSchedule(clientId);
            }}
          >
            No, send them a link
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <main className="container container-wide stack">
        <FailuresPanel />
        <div className="page-hero pcon-hero">
          <div>
            <p className="eyebrow">Video department</p>
            <h1 className="h1">Video Production Hub</h1>
            <p className="muted" style={{ margin: "8px 0 0", lineHeight: 1.6 }}>
              Book shoots, see which clients need one, and confirm the dates
              clients pick.
            </p>
          </div>
          <div className="pd-head-actions">
            <Link className="btn btn-ghost" href="/admin/production/scripts">Shoot sheets</Link>
            {isAdmin ? (
              <button className="btn btn-ghost" onClick={() => { closePanels(); setPanel({ kind: "settings" }); }}>
                Settings
              </button>
            ) : null}
            <button className="btn" onClick={() => openLog()}>
              + Schedule a production
            </button>
          </div>
        </div>

        {isAdmin && ghl?.configured && !ghl.connected ? (
          <p className="error" style={{ margin: 0 }}>
            GoHighLevel is disconnected, so scheduling texts will not send.
            {ghl.lastError ? ` ${ghl.lastError}` : ""}{" "}
            <a href="/api/ghl/connect">Connect GoHighLevel</a>
          </p>
        ) : null}

        <div className="tabs" role="tablist" aria-label="Production views">
          {([
            ["clients", "Clients", enrolled.length, false],
            ["bookings", "Bookings", requestedProductions.length || liveProductions.length, requestedProductions.length > 0],
            ["activity", "Outreach log", reachouts.length, false],
          ] as Array<[ProductionTab, string, number, boolean]>).map(([key, label, n, alert]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              className={`tab ${tab === key ? "active" : ""}`}
              onClick={() => setTab(key)}
            >
              {label}
              <span className={`tab-count${alert ? " pd-alert" : ""}`}>
                {alert ? `${n} to confirm` : n}
              </span>
            </button>
          ))}
        </div>

        {error ? <p className="error">{error}</p> : null}

        {tab === "clients" ? (
          <>
            {requestedProductions.length ? (
              <div className="pd-confirm">
                <strong>
                  {requestedProductions.length} date{requestedProductions.length === 1 ? "" : "s"} to confirm
                </strong>
                <div className="pd-confirm-list">
                  {requestedProductions.map((p) => (
                    <div key={p.id} className="pd-confirm-row">
                      <span className="pd-confirm-name">{p.client_name}</span>
                      <span className="muted">
                        {fmtWhen(p.send_date)}
                        {p.send_time ? ` at ${fmtTime(p.send_time)}` : ""}
                        {p.duration === "full" ? " · full day" : ""}
                      </span>
                      <Link className="btn btn-sm" href={`/admin/production/${p.id}`}>
                        Review
                      </Link>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
            <div className="pcon-toolbar">
              <div className="pcon-chips">
                {STATUS_CHIPS.map(([key, label, hint]) => (
                  <button
                    key={key}
                    type="button"
                    className="pcon-chip"
                    title={hint}
                    aria-pressed={statusFilter === key}
                    onClick={() => setStatusFilter(key)}
                  >
                    <span className="n">{chipCount[key]}</span> {label}
                  </button>
                ))}
              </div>
              <div className="pcon-toolbar-filters">
                <input
                  type="search"
                  className="pd-search"
                  placeholder="Search clients"
                  aria-label="Search clients"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <select
                  className="select-clean pd-select"
                  aria-label="Colour week"
                  value={colorFilter}
                  onChange={(e) => setColorFilter(e.target.value as ColorWeek | "all")}
                >
                  <option value="all">All colour weeks</option>
                  <option value="purple">Purple week</option>
                  <option value="red">Red week</option>
                  <option value="blue">Blue week</option>
                  <option value="green">Green week</option>
                </select>
                <label className="row" style={{ gap: 8, cursor: "pointer" }}>
                  <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
                  <span className="muted">Show inactive</span>
                </label>
              </div>
            </div>

            {loading ? (
              <p className="muted">Loading...</p>
            ) : visible.length === 0 ? (
              <div className="empty">
                <p>
                  {search
                    ? "No clients match that search."
                    : statusFilter === "need"
                      ? "Nobody needs a shoot right now."
                      : statusFilter === "asked"
                        ? "Nobody is waiting on a booking."
                        : statusFilter === "booked"
                          ? "No shoots on the books."
                          : "No clients to show."}
                </p>
              </div>
            ) : (
              <div className="pcon-list">
                {visible.map((r) => {
                  const c = r.client;
                  const when = whenCopy(r, today);
                  const had = shootCount(r);
                  const first = !c.last_production_date;
                  return (
                    <div
                      key={c.id}
                      className="pcon-band"
                      data-week={c.color_week}
                      style={{ opacity: c.active ? 1 : 0.55 }}
                    >
                      <div className="pcon-rail" aria-hidden="true" />
                      <div className="pcon-in">
                        <div className="pcon-who">
                          <button
                            type="button"
                            className="pd-name"
                            onClick={() => { closePanels(); setPanel({ kind: "client", id: c.id }); }}
                          >
                            <h3>{c.name}</h3>
                          </button>
                          <p className="pcon-meta">{metaLine(c)}</p>
                        </div>

                        <div className="pcon-when-block">
                          <span className="pcon-k">When</span>
                          <strong>{when.title}</strong>
                          <span className="muted">{when.sub}</span>
                        </div>

                        <div className="pcon-count">
                          <span className="pcon-k">Done</span>
                          <strong>{had}</strong>
                          <span className="muted">{had === 1 ? "shoot" : "shoots"}</span>
                        </div>

                        <div className="pcon-act">
                          <div className="pcon-act-row">
                            {pill(r)}
                            {c.outreach_paused ? <span className="pcon-pill is-bad">Paused</span> : null}
                            {r.openExtraRequest?.kind === "first" ? (
                              <span className="pcon-pill is-warn">Invited</span>
                            ) : null}
                            {r.existingSend ? (
                              <Link className="btn btn-secondary btn-sm" href={`/admin/production/${r.existingSend.id}`}>
                                View booking
                              </Link>
                            ) : first && isAdmin && !r.openExtraRequest ? (
                              <button className="btn btn-sm" type="button" onClick={() => openExtraAsk(c.id, "first")}>
                                Invite
                              </button>
                            ) : (
                              <button className="btn btn-secondary btn-sm" onClick={() => openLog(c.id)}>
                                Schedule
                              </button>
                            )}
                            <button
                              className="btn btn-ghost btn-sm"
                              onClick={() => { closePanels(); setPanel({ kind: "client", id: c.id }); }}
                            >
                              Details
                            </button>
                          </div>
                          {r.lastText?.line ? <p className="pcon-hint">{r.lastText.line}</p> : null}
                          {linkMessage[c.id] ? <p className="pcon-hint">{linkMessage[c.id]}</p> : null}
                        </div>
                        <div style={{ gridColumn: "1 / -1", display: "flex", flexWrap: "wrap", gap: "6px 20px", fontSize: 13 }}>
                          {r.tracker.cycles.map(m => (
                            <span key={m.month}><strong>{monthLabel(m.month)}</strong> · {m.state}{m.date && ` · ${fmtDate(m.date)}`}</span>
                          ))}
                          <span className={r.tracker.warning ? "error" : "muted"}>{r.tracker.reason}</span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        ) : tab === "bookings" ? (
          <>
            <div className="pd-seg" role="group" aria-label="Which bookings">
              {([
                ["requested", "To confirm"],
                ["upcoming", "Upcoming"],
                ["past", "Past · review"],
                ["done", "Done"],
                ["cancelled", "Cancelled"],
              ] as Array<[BookingFilter, string]>).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={bookingFilter === key}
                  onClick={() => setBookingFilter(key)}
                >
                  {label} <span className="pd-seg-n">{bookingCounts[key]}</span>
                </button>
              ))}
            </div>
            <ProductionQueue
              productions={visibleProductions}
              loading={loading}
              isAdmin={isAdmin}
              onCancel={(id) => setCancelled(id, true)}
              onRestore={(id) => setCancelled(id, false)}
              onDelete={removeProduction}
              emptyLabel={
                bookingFilter === "past" ? "No past shoots to review." : bookingFilter === "requested"
                  ? "Nothing waiting for you to confirm."
                  : bookingFilter === "upcoming"
                    ? "No upcoming productions."
                    : bookingFilter === "done"
                      ? "No completed productions yet."
                      : "Nothing cancelled."
              }
            />
          </>
        ) : (
          <ReachoutLog reachouts={reachouts} loading={loading} today={today} />
        )}
      </main>

      {!panelOpen ? null : sampleOpen && isAdmin ? (
        <SidePanel
          title="Send a sample scheduling text"
          subtitle="Texts the number you type, with a test scheduling link. It does not look up a client. Client texts stay off until PRODUCTION_SMS_ENABLED is set to 1."
          onClose={closePanels}
        >
          <form className="stack" onSubmit={submitSampleText}>
            <div className="field">
              <label htmlFor="sample-phone">Phone</label>
              <input
                id="sample-phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                placeholder="(415) 555-0134"
                value={samplePhone}
                onChange={(e) => setSamplePhone(e.target.value)}
              />
            </div>
            <div className="pd-grid-2">
              <div className="field">
                <label htmlFor="sample-name">First name</label>
                <input
                  id="sample-name"
                  type="text"
                  placeholder="Michael"
                  value={sampleName}
                  onChange={(e) => setSampleName(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="sample-email">Email, if the number is shared</label>
                <input
                  id="sample-email"
                  type="email"
                  autoComplete="email"
                  placeholder="michael@example.com"
                  value={sampleEmail}
                  onChange={(e) => setSampleEmail(e.target.value)}
                />
              </div>
            </div>
            <label className="row" htmlFor="sample-omit-link" style={{ gap: 8 }}>
              <input
                id="sample-omit-link"
                type="checkbox"
                checked={sampleOmitLink}
                onChange={(e) => setSampleOmitLink(e.target.checked)}
              />
              Send without the link
            </label>
            <p className="pd-hint" style={{ margin: 0 }}>
              {sampleOmitLink
                ? "Brand name and Reply STOP only, with no link, so you can see whether the link is what the carrier blocks."
                : "Starts with Marketing Empire Group and ends with Reply STOP to opt out. If the number is on more than one contact, the email picks the right one. Nothing is merged or deleted."}
            </p>
            {sampleOutcome?.plain ? (
              <p className="error">{sampleOutcome.plain}</p>
            ) : sampleError ? (
              <p className="error">{sampleError}</p>
            ) : null}
            {sampleSent && sampleOutcome?.delivery ? (
              <p style={{ margin: 0, lineHeight: 1.6 }}>
                GHL says this text is {sampleOutcome.delivery}.
                {sampleOutcome.delivery === "queued"
                  ? " That means it was accepted, and delivery is not confirmed yet."
                  : ""}
              </p>
            ) : null}
            <details className="pd-advanced">
              <summary>GHL details</summary>
              <SmsDiagnostics diag={sampleDiag} />
              <SmsOutcomeDetail outcome={sampleOutcome} />
            </details>
            <div className="pd-panel-foot">
              <button className="btn" type="submit" disabled={sampleSaving}>
                {sampleSaving ? "Checking delivery..." : "Send sample text"}
              </button>
              <button className="btn btn-ghost" type="button" onClick={closePanels}>
                Close
              </button>
            </div>
          </form>
        </SidePanel>
      ) : manual && isAdmin ? (
        <SidePanel
          title="Schedule a production"
          subtitle="Opens a booking window for the dates you pick and copies a link for you to send the client. No email or Basecamp goes out."
          onClose={closePanels}
        >
          <form className="stack" onSubmit={submitManualSchedule}>
            {scheduleModeSwitch("link", manual.clientId)}
            <div className="field">
              <label htmlFor="manual-client">Client</label>
              <select
                id="manual-client"
                className="select-clean"
                value={manual.clientId}
                onChange={(e) => setManual({ ...manual, clientId: e.target.value })}
              >
                <option value="">Pick a client</option>
                {manualClients.map((r) => (
                  <option key={r.client.id} value={r.client.id}>{r.client.name}</option>
                ))}
              </select>
            </div>
            <div className="pd-grid-2">
              <div className="field">
                <label htmlFor="manual-start">They can book from</label>
                <input
                  id="manual-start"
                  type="date"
                  value={manual.windowStart}
                  onChange={(e) => setManual({ ...manual, windowStart: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="manual-end">Until</label>
                <input
                  id="manual-end"
                  type="date"
                  value={manual.windowEnd}
                  onChange={(e) => setManual({ ...manual, windowEnd: e.target.value })}
                />
              </div>
            </div>
            {manualError ? <p className="error">{manualError}</p> : null}
            {manualLink ? (
              <div className="stack" style={{ gap: 8 }}>
                <p className="muted" style={{ margin: 0, fontSize: 13 }}>
                  Window open and link copied. Send it to the client:
                </p>
                <code className="pd-link">{manualLink}</code>
                <div className="pd-panel-foot">
                  <button
                    className="btn btn-sm"
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(manualLink);
                      } catch {
                        /* shown above */
                      }
                    }}
                  >
                    Copy link again
                  </button>
                  <button className="btn btn-ghost btn-sm" type="button" onClick={closePanels}>
                    Done
                  </button>
                </div>
              </div>
            ) : (
              <div className="pd-panel-foot">
                <button className="btn" type="submit" disabled={manualSaving}>
                  {manualSaving ? "Opening..." : "Open window and copy link"}
                </button>
                <button className="btn btn-ghost" type="button" onClick={closePanels}>
                  Cancel
                </button>
              </div>
            )}
          </form>
        </SidePanel>
      ) : logging ? (
        <SidePanel
          title="Schedule a production"
          subtitle="Pick the client and the date. It shows in Bookings and their scheduling reminders stop."
          onClose={closePanels}
        >
          <form className="stack" onSubmit={submitLog}>
            {scheduleModeSwitch("book", logging.clientId)}

            <div className="field">
              <label htmlFor="log-client">Client</label>
              <select
                id="log-client"
                className="select-clean"
                value={logging.clientId}
                onChange={(e) => chooseLogClient(e.target.value)}
              >
                <option value="">Pick a client</option>
                {schedulableClients.map((r) => (
                  <option key={r.client.id} value={r.client.id}>
                    {r.client.name}
                    {r.client.active ? "" : " (inactive)"}
                  </option>
                ))}
              </select>
            </div>

            <div className="pd-grid-3">
              <div className="field">
                <label htmlFor="log-date">Date</label>
                <input
                  id="log-date"
                  type="date"
                  value={logging.date}
                  min={isAdmin ? undefined : today || undefined}
                  aria-invalid={logDateIsWeekend ? true : undefined}
                  onChange={(e) => setLogging({ ...logging, cadenceWindowStart: "", date: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="log-time">Start time</label>
                <select
                  id="log-time"
                  className="select-clean"
                  value={logging.time}
                  onChange={(e) => setLogging({ ...logging, time: e.target.value })}
                >
                  <option value="" disabled={Boolean(logAvailability?.fullDayBlocked)}>
                    No time set{logAvailability?.fullDayBlocked ? " (unavailable)" : ""}
                  </option>
                  {["09:00", "10:00", "11:00", "12:00", "13:00"].map((t) => {
                    const blocked = Boolean(
                      logging.duration === "full"
                        ? logAvailability?.fullDayBlocked
                        : logAvailability?.blockedHalfSlots?.includes(t)
                    );
                    return (
                      <option key={t} value={t} disabled={blocked}>
                        {fmtTime(t)}{blocked ? " (unavailable)" : ""}
                      </option>
                    );
                  })}
                </select>
              </div>
              <div className="field">
                <label htmlFor="log-duration">Length</label>
                <select
                  id="log-duration"
                  className="select-clean"
                  value={logging.duration}
                  onChange={(e) => setLogging({ ...logging, duration: e.target.value as "half" | "full" })}
                >
                  <option value="half">4 hours</option>
                  <option value="full" disabled={Boolean(logAvailability?.fullDayBlocked)}>
                    Full day{logAvailability?.fullDayBlocked ? " (unavailable)" : ""}
                  </option>
                </select>
              </div>
            </div>
            {logRow && logWindow ? (
              <div className="field">
                <label htmlFor="log-cycle">Counts toward</label>
                <select id="log-cycle" className="select-clean" value={selected || logExtra ? cycle : "custom"}
                  onChange={e => setLogging({ ...logging, cadenceWindowStart: e.target.value })}>
                  {logRow.tracker.options.map(w => (
                    <option key={w.start} value={w.start}>{monthLabel(w.month)} · {fmtWindow(w)}</option>
                  ))}
                  <option value="extra">Extra shoot</option>
                  {isAdmin && <option value="custom">Other production week…</option>}
                </select>
                {!selected && !logExtra && (
                  <input type="date" aria-label="Other production week" value={cycle === "custom" ? "" : cycle}
                    onChange={e => setLogging({ ...logging, cadenceWindowStart: e.target.value })} />
                )}
                <span className="pd-hint">
                  {selected ? `Stops booking outreach for ${monthLabel(selected.month)} only.`
                    : logExtra ? "Regular booking outreach stays unchanged." : "Choose a day in the production week to credit."}
                </span>
              </div>
            ) : logRow ? <p className="pd-hint">No cadence configured. This is an extra shoot.</p> : null}
            {logDateIsWeekend && <p className="error" role="alert">{WEEKDAY_ONLY_ERROR}</p>}
            {logAvailability?.message ? (
              <p className="error" style={{ margin: 0 }}>{logAvailability.message}</p>
            ) : null}

            <div className="field">
              <label>Status</label>
              <div className="pd-seg pd-seg-full" role="group" aria-label="Status">
                {([
                  ["scheduled", "Booked"],
                  ["requested", "Not confirmed yet"],
                  ...(isAdmin ? [["sent", "Already happened"]] : []),
                ] as Array<[LogForm["status"], string]>).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={logging.status === key}
                    onClick={() => setLogging({ ...logging, status: key })}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <span className="pd-hint">
                {logging.status === "requested"
                  ? "Shows as Confirm date until someone confirms it."
                  : logging.status === "scheduled"
                    ? "Locked in. Shows as Booked."
                    : "Records a shoot that already took place."}
              </span>
            </div>

            <div className="field">
              <label htmlFor="log-note">Note for the crew</label>
              <textarea
                id="log-note"
                rows={3}
                value={logging.note}
                onChange={(e) => setLogging({ ...logging, note: e.target.value })}
                placeholder="Parking, on-site contact, anything the videographer needs."
              />
            </div>

            <div className="stack" style={{ gap: 10 }}>
              <label className="row" style={{ gap: 8 }}>
                <input
                  type="checkbox"
                  checked={logging.notifyClient}
                  onChange={(e) => setLogging({ ...logging, notifyClient: e.target.checked })}
                />
                <span>Email the client a confirmation</span>
              </label>
              <label className="row" style={{ gap: 8 }}>
                <input
                  type="checkbox"
                  checked={logging.notifyTeam}
                  onChange={(e) => setLogging({ ...logging, notifyTeam: e.target.checked })}
                />
                <span>Post it to the Video Editing Campfire</span>
              </label>
              {!logExtra && logging.status === "sent" ? (
                <label className="row" style={{ gap: 8 }}>
                  <input
                    type="checkbox"
                    checked={logging.advanceAnchor}
                    onChange={(e) => setLogging({ ...logging, advanceAnchor: e.target.checked })}
                  />
                  <span>Make this their last production date</span>
                </label>
              ) : null}
            </div>

            {!logExtra && logging.status === "sent" && logging.advanceAnchor && (
              <p className="pd-hint">Future production weeks follow the credited cycle. The actual shoot date stays in history.</p>
            )}

            {logError ? <p className="error">{logError}</p> : null}

            <div className="pd-panel-foot">
              <button className="btn" type="submit" disabled={logSaving || logDateIsWeekend || cycle === "custom"}>
                {logSaving ? "Saving..." : logging.status === "sent" ? "Log production" : "Schedule production"}
              </button>
              <button className="btn btn-ghost" type="button" onClick={closePanels}>
                Cancel
              </button>
            </div>
          </form>
        </SidePanel>
      ) : extraAsk && isAdmin ? (
        <SidePanel
          title={extraAsk.kind === "first" ? "Invite to a first production" : "Ask for an extra production"}
          subtitle={inviteRow ? inviteRow.client.name : undefined}
          onClose={closePanels}
        >
          <div className="stack">
            {scheduleModeSwitch("link", extraAsk.clientId)}
            {extraAskForm(extraAsk.clientId)}
          </div>
        </SidePanel>
      ) : panelRow ? (
        <SidePanel
          title={editableField(panelRow, "name", "text", panelRow.client.name, <span>{panelRow.client.name}</span>)}
          subtitle={metaLine(panelRow.client)}
          onClose={closePanels}
        >
          {(() => {
            const r = panelRow;
            const c = r.client;
            const hint = rowHint(r, Boolean(c.outreach_paused));
            return (
              <div className="stack" style={{ gap: 22 }}>
                <div className="row" style={{ gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                  {pill(r)}
                  {c.outreach_paused ? <span className="pcon-pill is-bad">Outreach paused</span> : null}
                  <span style={{ flex: 1 }} />
                  {r.existingSend ? (
                    <Link className="btn btn-secondary btn-sm" href={`/admin/production/${r.existingSend.id}`}>
                      View booking
                    </Link>
                  ) : (
                    <button className="btn btn-sm" onClick={() => openLog(c.id)}>
                      Schedule
                    </button>
                  )}
                </div>

                {hint || r.lastText?.line || r.lastText?.detail ? (
                  <div className="pd-notes">
                    {hint ? <p>{hint}</p> : null}
                    {r.lastText?.line ? <p>{r.lastText.line}</p> : null}
                    {r.lastText?.detail ? <p>{r.lastText.detail}</p> : null}
                  </div>
                ) : null}

                {r.window ? <div className="pd-strip-wrap" data-week={c.color_week}>{windowStrip(r)}</div> : null}

                <section className="pd-section">
                  <h4>Schedule</h4>
                  <dl className="pd-fields">
                    <dt>Colour week</dt>
                    <dd>{editableField(r, "color_week", "select", c.color_week, <span>{c.color_week ? colorLabel(c.color_week) : "Not set"}</span>, COLOR_OPTIONS)}</dd>
                    <dt>Cadence</dt>
                    <dd>{editableField(r, "production_cadence", "select", c.production_cadence, <span>{c.production_cadence ? CADENCE_LABEL[c.production_cadence] : "Not set"}</span>, CADENCE_OPTIONS)}</dd>
                    <dt>Videographer</dt>
                    <dd>{editableField(r, "videographer_id", "select", c.videographer_id, <span>{vidName(c.videographer_id) || "Unassigned"}</span>, vidOptions)}</dd>
                    <dt>Last shoot</dt>
                    <dd>{editableField(r, "last_production_date", "date", c.last_production_date || "", <span>{fmtDate(c.last_production_date)}</span>)}</dd>
                    <dt>Shoots done</dt>
                    <dd>{shootCount(r)}</dd>
                    {isAdmin ? (
                      <>
                        <dt>Status</dt>
                        <dd>
                          {editableField(
                            r, "status_override", "select", c.status_override || "",
                            <span>
                              {c.status_override
                                ? `${STATUS_LABEL[r.status]} (set by hand${HANDLED.includes(r.status) ? ", outreach stopped" : ""})`
                                : `${STATUS_LABEL[r.realStatus]} (automatic)`}
                            </span>,
                            STATUS_OVERRIDE_OPTIONS
                          )}
                        </dd>
                      </>
                    ) : null}
                  </dl>
                </section>

                <section className="pd-section">
                  <h4>Contact</h4>
                  <dl className="pd-fields">
                    <dt>Client contact</dt>
                    <dd>
                      {isAdmin ? (
                        <ContactPicker
                          client={c}
                          roster={people[c.id]}
                          onOpen={() => loadPeople(c.id)}
                          onPick={(person) => pickContact(c.id, person)}
                        />
                      ) : (
                        <span>{c.contact_name || "Not set"}</span>
                      )}
                    </dd>
                    <dt>Email</dt>
                    <dd>{editableField(r, "contact_email", "text", usableEmail(c.contact_email), <span>{usableEmail(c.contact_email) || "Not set"}</span>)}</dd>
                    <dt>Phone</dt>
                    <dd>{editableField(r, "contact_phone", "text", c.contact_phone, <span>{c.contact_phone || "Not set"}</span>)}</dd>
                    <dt>Account manager</dt>
                    <dd>{editableField(r, "account_manager", "select", c.account_manager, <span>{c.account_manager || "Not set"}</span>, ACCOUNT_MANAGER_OPTIONS)}</dd>
                    <dt>Basecamp project</dt>
                    <dd>{editableField(r, "basecamp_project_id", "text", c.basecamp_project_id, <span>{c.basecamp_project_id || "Not set"}</span>)}</dd>
                  </dl>
                </section>

                <section className="pd-section">
                  <h4>Outreach</h4>
                  <dl className="pd-fields">
                    <dt>Last contacted</dt>
                    <dd>
                      {r.lastReachout ? (
                        <span title={r.lastReachout.detail || undefined}>
                          {fmtDate(r.lastReachout.ymd)}{" "}
                          <span className="muted">({REACHOUT_LABEL[r.lastReachout.channel]})</span>
                        </span>
                      ) : (
                        "Never"
                      )}
                    </dd>
                    <dt>This window</dt>
                    <dd>
                      {outreachCount(r) > 0
                        ? `Asked ${outreachCount(r)} time${outreachCount(r) === 1 ? "" : "s"}`
                        : "Not asked yet"}
                    </dd>
                    <dt>Window emailed</dt>
                    <dd>{r.lastWindowEmailed ? fmtDate(r.lastWindowEmailed) : "Never"}</dd>
                    {isAdmin ? (
                      <>
                        <dt>Automated outreach</dt>
                        <dd>
                          <button
                            className="btn btn-ghost btn-sm"
                            onClick={() => setOutreachPaused(c.id, !c.outreach_paused)}
                            title={
                              c.outreach_paused
                                ? "Start emailing and posting Basecamp nudges again."
                                : "Stop all automated outreach for this client until you switch it back on."
                            }
                          >
                            {c.outreach_paused ? "Resume outreach" : "Pause outreach"}
                          </button>
                        </dd>
                        <dt>Scheduling link</dt>
                        <dd>
                          {c.color_week && c.production_cadence ? (
                            <button className="btn btn-ghost btn-sm" onClick={() => copyLink(c.id)}>
                              Copy link
                            </button>
                          ) : (
                            <span className="muted">Needs a colour week and cadence first</span>
                          )}
                        </dd>
                        <dt>Booking window</dt>
                        <dd>
                          {r.openExtraRequest ? (
                            <div className="row" style={{ gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                              <span className="pcon-pill is-warn">
                                Open {fmtDate(r.openExtraRequest.windowStart)} to {fmtDate(r.openExtraRequest.windowEnd)}
                              </span>
                              <button className="btn btn-ghost btn-sm" onClick={() => copyLink(c.id)}>
                                Copy link
                              </button>
                              <button
                                className="btn btn-ghost btn-sm"
                                disabled={extraAskBusyId === r.openExtraRequest.id}
                                onClick={() => resendExtraAsk(r.openExtraRequest!.id)}
                              >
                                Resend email
                              </button>
                              <button
                                className="btn btn-ghost btn-sm"
                                disabled={extraAskBusyId === r.openExtraRequest.id}
                                onClick={() => cancelExtraAsk(r.openExtraRequest!.id)}
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                              <button className="btn btn-ghost btn-sm" onClick={() => openManualSchedule(c.id)}>
                                Send a booking link
                              </button>
                              {!c.last_production_date ? (
                                <button className="btn btn-ghost btn-sm" onClick={() => openExtraAsk(c.id, "first")}>
                                  Invite to first shoot
                                </button>
                              ) : null}
                            </div>
                          )}
                        </dd>
                      </>
                    ) : null}
                  </dl>
                  {linkMessage[c.id] ? (
                    <p className="pd-hint">{linkMessage[c.id]}</p>
                  ) : null}
                </section>

                {isAdmin ? (
                  <section className="pd-section pd-danger">
                    <h4>Client settings</h4>
                    <dl className="pd-fields">
                      <dt>Active</dt>
                      <dd>{editableField(r, "active", "select", c.active ? "1" : "0", <span>{c.active ? "Yes" : "No"}</span>, ACTIVE_OPTIONS)}</dd>
                    </dl>
                    <button
                      className="btn btn-danger btn-sm"
                      onClick={() => {
                        if (confirm(`Take ${c.name} out of production scheduling altogether? They keep every record, they just stop getting production windows and reminders.`)) {
                          setEnrolled(c.id, false);
                          closePanels();
                        }
                      }}
                    >
                      Stop scheduling this client
                    </button>
                  </section>
                ) : null}
              </div>
            );
          })()}
        </SidePanel>
      ) : panel?.kind === "settings" && isAdmin ? (
        <SidePanel
          title="Production settings"
          subtitle="Crew availability, connections, and clients taken out of scheduling."
          onClose={closePanels}
        >
          <div className="stack" style={{ gap: 22 }}>
            <section className="pd-section">
              <div className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
                <h4>Videographers</h4>
                <button className="btn btn-ghost btn-sm" onClick={addVideographer}>+ Add videographer</button>
              </div>
              <p className="pd-hint" style={{ margin: "0 0 10px" }}>
                One production per day each. Click a day to make it a standing day off.
              </p>
              {videographers.length ? (
                <div className="stack" style={{ gap: 8 }}>
                  {videographers.map((v) => {
                    const off = daysOff(v);
                    return (
                      <div key={v.id} className="pd-vid">
                        <span className="pd-vid-name">{v.name}</span>
                        <span className="pd-days">
                          {WEEKDAYS.map((d) => {
                            const available = !off.includes(d.n);
                            return (
                              <button
                                key={d.n}
                                type="button"
                                aria-pressed={available}
                                title={available ? `Shoots ${d.label}` : `Off ${d.label}`}
                                onClick={() =>
                                  setDaysOff(v.id, available ? [...off, d.n] : off.filter((n) => n !== d.n))
                                }
                              >
                                {d.label}
                              </button>
                            );
                          })}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <span className="muted" style={{ fontSize: 13 }}>None yet.</span>
              )}
            </section>

            <section className="pd-section">
              <h4>Basecamp</h4>
              {bc ? (
                <>
                  <p className="row" style={{ gap: 8, margin: "0 0 10px", alignItems: "center", flexWrap: "wrap" }}>
                    <span className="color-dot" style={{ background: bc.connected ? "var(--success)" : "var(--border-strong)" }} />
                    <span className="muted">
                      {bc.connected
                        ? bc.identity ? `Connected. Posts as ${bc.identity.name}.` : "Connected."
                        : bc.configured ? "Not connected." : "Not configured."}
                    </span>
                  </p>
                  {bc.personalLoginInUse ? (
                    <p className="error" style={{ fontSize: 12 }}>
                      Using {bc.personalLoginInUse.name}&apos;s personal login. Reconnect as the
                      mascot account so automated posts are not attributed to them.
                    </p>
                  ) : null}
                </>
              ) : null}
              <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                {bc?.configured && !bc.connected ? (
                  <a className="btn btn-sm" href="/api/basecamp/connect">Connect Basecamp</a>
                ) : null}
                {bc?.connected ? (
                  <>
                    <button className="btn btn-sm" onClick={autoMatch}>Auto-match projects</button>
                    <button className="btn btn-sm" onClick={() => runMatch({ createMissing: true, dryRun: true })}>
                      Import clients
                    </button>
                  </>
                ) : null}
                <button className="btn btn-sm" type="button" disabled={scheduleSyncing} onClick={syncProductionSchedule}>
                  {scheduleSyncing ? "Adding..." : "Add shoots to the Basecamp schedule"}
                </button>
                {bc?.connected ? (
                  <button className="btn btn-ghost btn-sm" onClick={disconnectBc}>Disconnect</button>
                ) : null}
              </div>
              {scheduleSyncMessage ? (
                <p className={scheduleSyncError ? "error" : "muted"} style={{ marginTop: 10 }}>{scheduleSyncMessage}</p>
              ) : null}
              {matchMsg ? <p className="muted" style={{ marginTop: 10 }}>{matchMsg}</p> : null}
              {importPreview ? (
                <div className="card card-pad" style={{ marginTop: 12 }}>
                  <strong>Preview: nothing has been changed yet</strong>
                  <p className="muted" style={{ fontSize: 13, margin: "6px 0 12px" }}>
                    {importPreview.linked.length} existing clients would be linked to a project,{" "}
                    {importPreview.created.length} new clients would be created,{" "}
                    {importPreview.skippedInternal.length} internal projects skipped.
                  </p>
                  {importPreview.created.length ? (
                    <details style={{ marginBottom: 8 }}>
                      <summary>New clients to create ({importPreview.created.length})</summary>
                      <ul style={{ fontSize: 13, marginTop: 8 }}>
                        {importPreview.created.map((x) => <li key={x.project}>{x.client}</li>)}
                      </ul>
                    </details>
                  ) : null}
                  {importPreview.linked.length ? (
                    <details style={{ marginBottom: 8 }}>
                      <summary>Existing clients to link ({importPreview.linked.length})</summary>
                      <ul style={{ fontSize: 13, marginTop: 8 }}>
                        {importPreview.linked.map((x) => <li key={x.client}>{x.client} → {x.project}</li>)}
                      </ul>
                    </details>
                  ) : null}
                  {importPreview.ambiguous.length ? (
                    <details style={{ marginBottom: 8 }}>
                      <summary>Ambiguous, left alone ({importPreview.ambiguous.length}). Set these by hand</summary>
                      <ul style={{ fontSize: 13, marginTop: 8 }}>
                        {importPreview.ambiguous.map((a) => <li key={a.client}>{a.client}: {a.options.join(" | ")}</li>)}
                      </ul>
                    </details>
                  ) : null}
                  {importPreview.noProject.length ? (
                    <details style={{ marginBottom: 12 }}>
                      <summary>No Basecamp project found ({importPreview.noProject.length})</summary>
                      <p style={{ fontSize: 13, marginTop: 8 }}>{importPreview.noProject.join(", ")}</p>
                    </details>
                  ) : null}
                  <div className="row" style={{ gap: 8 }}>
                    <button className="btn btn-sm" onClick={() => runMatch({ createMissing: true, dryRun: false })}>
                      Apply these changes
                    </button>
                    <button className="btn btn-ghost btn-sm" onClick={() => setImportPreview(null)}>
                      Cancel
                    </button>
                  </div>
                </div>
              ) : null}
              <div style={{ marginTop: 12 }}>
                <MissingBasecampProjects />
              </div>
            </section>

            <section className="pd-section">
              <h4>Texting (GoHighLevel)</h4>
              {ghl ? (
                <p className="row" style={{ gap: 8, margin: "0 0 10px", alignItems: "center", flexWrap: "wrap" }}>
                  <span className="color-dot" style={{ background: ghl.connected ? "var(--success)" : "var(--border-strong)" }} />
                  <span className="muted">
                    {ghl.connected ? "Connected." : ghl.configured ? "Disconnected." : "Not configured."}
                  </span>
                  {ghl.lastError ? <span className="error" style={{ fontSize: 12 }}>{ghl.lastError}</span> : null}
                </p>
              ) : null}
              <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                {ghl?.configured ? (
                  <a className="btn btn-sm" href="/api/ghl/connect">
                    {ghl.connected ? "Reconnect" : "Connect GoHighLevel"}
                  </a>
                ) : null}
                <button className="btn btn-ghost btn-sm" type="button" onClick={openSampleText}>
                  Send a test text
                </button>
              </div>
            </section>

            <section className="pd-section">
              <h4>Removed from scheduling ({removed.length})</h4>
              {removed.length ? (
                <div className="stack" style={{ gap: 6 }}>
                  {removed.map((r) => (
                    <div key={r.client.id} className="row" style={{ justifyContent: "space-between", alignItems: "center" }}>
                      <span>{r.client.name}</span>
                      <button className="btn btn-ghost btn-sm" onClick={() => setEnrolled(r.client.id, true)}>
                        Add back
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="pd-hint" style={{ margin: 0 }}>Every client is in scheduling.</p>
              )}
            </section>
          </div>
        </SidePanel>
      ) : null}
    </div>
  );
}

// A right-hand panel over the page. Escape or a click on the backdrop closes it.
function SidePanel({
  title,
  subtitle,
  onClose,
  children,
}: {
  title: React.ReactNode;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Escape inside a field belongs to the field (it cancels an inline edit),
      // so only close when focus is elsewhere.
      const el = e.target as HTMLElement | null;
      if (el && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) return;
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="pd-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <aside className="pd-panel" role="dialog" aria-modal="true">
        <header className="pd-panel-head">
          <div style={{ minWidth: 0 }}>
            <h2 className="h3" style={{ margin: 0 }}>{title}</h2>
            {subtitle ? <p className="muted" style={{ margin: "6px 0 0", fontSize: 13, lineHeight: 1.5 }}>{subtitle}</p> : null}
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close">
            Close
          </button>
        </header>
        <div className="pd-panel-body">{children}</div>
      </aside>
    </div>
  );
}

// Every outbound contact, newest first, grouped by the day it went out.
//
// This is the surface that answers "who did we reach out to". The sweep touches
// clients on three channels and only the email channel was ever reported, so a
// run that chased six clients on Basecamp read as having contacted nobody.
function ReachoutLog({
  reachouts,
  loading,
  today,
}: {
  reachouts: Reachout[];
  loading: boolean;
  today: string;
}) {
  if (loading) return <p className="muted">Loading reach-outs...</p>;
  if (!reachouts.length) {
    return (
      <div className="empty">
        <p>No reach-outs logged yet.</p>
        <p className="muted">
          Every scheduling email, Basecamp card, and follow-up comment lands here
          once the next sweep runs.
        </p>
      </div>
    );
  }

  // Group by date. The API returns newest first, so insertion order is already
  // the order we want.
  const days = new Map<string, Reachout[]>();
  for (const r of reachouts) {
    const list = days.get(r.ymd) || [];
    list.push(r);
    days.set(r.ymd, list);
  }

  return (
    <div className="stack">
      {[...days].map(([ymd, items]) => {
        const clients = new Set(items.map((i) => i.client_id));
        return (
          <div key={ymd} className="card card-pad stack">
            <div className="row" style={{ justifyContent: "space-between", alignItems: "baseline", gap: 12 }}>
              <h2 className="h3" style={{ margin: 0 }}>
                {ymd === today ? "Today" : fmtDate(ymd)}
              </h2>
              <span className="muted">
                {clients.size} client{clients.size === 1 ? "" : "s"},{" "}
                {items.length} contact{items.length === 1 ? "" : "s"}
              </span>
            </div>
            <table className="table">
              <thead>
                <tr>
                  <th>Client</th>
                  <th>Channel</th>
                  <th>Sent to</th>
                  <th>Window</th>
                </tr>
              </thead>
              <tbody>
                {items.map((r) => (
                  <tr key={r.id}>
                    <td>{r.client_name}</td>
                    <td>
                      <span className="pcon-pill is-quiet">
                        {REACHOUT_LABEL[r.channel]}
                      </span>
                    </td>
                    <td className="muted">{r.detail || "Not recorded"}</td>
                    <td className="muted">
                      {r.window_start ? fmtDate(r.window_start) : "None"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })}
    </div>
  );
}

// Pick the client contact from their Basecamp project's actual roster.
//
// A typed name had to match Basecamp exactly or the scheduling card was
// withheld and the client was never asked. Selecting from the real list makes
// that mistake unreachable, and stores the person's Basecamp id so a later
// rename on their side does not break the match either.
function ContactPicker({
  client,
  roster,
  onOpen,
  onPick,
}: {
  client: Client;
  roster?: { loading: boolean; people: BasecampPerson[]; reason?: string };
  onOpen: () => void;
  onPick: (person: BasecampPerson | null) => void;
}) {
  const [editing, setEditing] = useState(false);

  if (!editing) {
    const picked = client.basecamp_contact_id > 0;
    return (
      <span
        className="cell-clickable"
        title={
          picked
            ? "Picked from the Basecamp project. Click to change."
            : "Not picked from Basecamp, so this has to match a name on the project exactly. Click to pick from the roster."
        }
        role="button"
        tabIndex={0}
        onClick={() => {
          setEditing(true);
          onOpen();
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setEditing(true);
            onOpen();
          }
        }}
      >
        {client.contact_name || "Not set"}
        {client.contact_name && !picked ? (
          <span className="muted"> (typed)</span>
        ) : null}
      </span>
    );
  }

  if (roster?.loading) return <span className="muted">Loading roster...</span>;

  // No roster means the reason matters more than the control. Say what is wrong
  // rather than showing an empty dropdown.
  if (roster && !roster.people.length) {
    return (
      <span>
        <span className="muted">{roster.reason || "Nobody on that project."}</span>{" "}
        <button className="btn btn-ghost btn-sm" onClick={() => setEditing(false)}>
          Cancel
        </button>
      </span>
    );
  }

  const clients = (roster?.people || []).filter((p) => p.isClient);
  const staff = (roster?.people || []).filter((p) => !p.isClient);

  return (
    <span className="cell-editing">
      <select
        autoFocus
        defaultValue={String(client.basecamp_contact_id || "")}
        onChange={(e) => {
          const id = Number(e.target.value);
          const person = (roster?.people || []).find((p) => p.id === id) || null;
          setEditing(false);
          onPick(person);
        }}
        onBlur={() => setEditing(false)}
      >
        <option value="">Nobody picked</option>
        {clients.length ? (
          <optgroup label="On the client's side">
            {clients.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.mentionable ? "" : " (cannot be mentioned)"}
              </option>
            ))}
          </optgroup>
        ) : null}
        {staff.length ? (
          <optgroup label="Our people">
            {staff.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.mentionable ? "" : " (cannot be mentioned)"}
              </option>
            ))}
          </optgroup>
        ) : null}
      </select>
    </span>
  );
}

function ProductionQueue({
  productions,
  loading,
  emptyLabel,
  isAdmin,
  onCancel,
  onRestore,
  onDelete,
}: {
  productions: Production[];
  loading: boolean;
  emptyLabel: string;
  isAdmin: boolean;
  onCancel: (id: string) => void;
  onRestore: (id: string) => void;
  onDelete: (id: string, clientName: string) => void;
}) {
  if (loading) return <p className="muted">Loading productions...</p>;
  if (!productions.length) {
    return (
      <div className="empty">
        <p>{emptyLabel}</p>
      </div>
    );
  }

  // Same band shape as the client list, so moving between tabs doesn't feel
  // like moving between two different pages. The strip is a single day here,
  // because a booked production is one date rather than a range.
  return (
    <div className="pcon-list">
      {productions.map((production) => {
        const statusLabel = production.cancelled_at
          ? "Cancelled"
          : production.status === "requested"
            ? "Confirm date"
            : production.status === "sent"
              ? "Done"
              : "Booked";
        const tone = production.cancelled_at
          ? "is-quiet"
          : production.status === "requested"
            ? "is-warn"
            : "is-good";
        return (
          <div key={production.id} className="pcon-band">
            <div className="pcon-rail" aria-hidden="true" />
            <div className="pcon-in pcon-in-queue">
              <div className="pcon-who">
                <h3>
                  {production.client_name}
                  {!production.cadence_window_start ? (
                    <span
                      className="pcon-pill is-quiet"
                      style={{ marginLeft: 8, verticalAlign: "middle" }}
                      title="Requested outside the client's regular cadence. Does not affect their normal schedule."
                    >
                      Extra shoot
                    </span>
                  ) : null}
                </h3>
                <p className="pcon-meta">
                  {production.duration === "full" ? "Full day" : "4 hours"}
                  {" · "}
                  {production.videographer || "no videographer"}
                  {" · "}
                  {production.account_manager || "no manager"}
                </p>
              </div>

              <div className="pcon-strip">
                <div className="pcon-mon">{monthOf(production.send_date)}</div>
                <div className="pcon-cells">
                  <div className="pcon-cell is-on" title={fmtDate(production.send_date)}>
                    <span className="dow">
                      {DOW_LETTER[
                        Math.min(
                          4,
                          Math.max(
                            0,
                            new Date(`${production.send_date}T00:00:00Z`).getUTCDay() - 1
                          )
                        )
                      ]}
                    </span>
                    <span className="dnum">{dayNumber(production.send_date)}</span>
                  </div>
                </div>
                <div className="pcon-when">{fmtTime(production.send_time)}</div>
              </div>

              <div className="pcon-facts">
                <div className="pcon-line">
                  <span className="k">Date</span>
                  <span className="v">{fmtDate(production.send_date)}</span>
                </div>
              </div>

              <div className="pcon-act">
                <div className="pcon-act-row">
                  <span className={`pcon-pill ${tone}`}>{statusLabel}</span>
                  <Link
                    className="btn btn-secondary btn-sm"
                    href={`/admin/production/${production.id}`}
                  >
                    Open
                  </Link>
                  {isAdmin ? (
                    production.cancelled_at ? (
                      <>
                        <button className="btn btn-ghost btn-sm" onClick={() => onRestore(production.id)}>
                          Restore
                        </button>
                        <button
                          className="btn btn-danger btn-sm"
                          onClick={() => onDelete(production.id, production.client_name)}
                        >
                          Delete
                        </button>
                      </>
                    ) : (
                      <button
                        className="btn btn-ghost btn-sm"
                        title="Cancel this production. The client goes back to needing one."
                        onClick={() => onCancel(production.id)}
                      >
                        Cancel
                      </button>
                    )
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

type SmsNumber = {
  phoneNumber: string;
  friendlyName: string;
  sms: boolean;
  smsKnown: boolean;
  provider: string;
  a2pStatus: string;
};

type SmsLocationDetail = {
  id: string;
  name: string;
  reason: string;
  numbers: SmsNumber[];
  a2p: string;
  error?: string;
};

type SmsDiag = {
  enabled?: boolean;
  configuredLocationId?: string;
  configured?: SmsLocationDetail | null;
  candidates?: SmsLocationDetail[];
  error?: string;
  clientSendsEnabled?: boolean;
};

type SmsOutcome = {
  status?: string;
  delivery?: string;
  error?: string;
  plain?: string | null;
  fromNumber?: string;
  locationId?: string;
  locationName?: string;
  dnd?: string;
  messageId?: string;
  message?: string;
};

function numberLine(number: SmsNumber): string {
  const sms = number.smsKnown ? (number.sms ? "SMS" : "no SMS") : "SMS unknown";
  const provider = number.provider || "provider unknown";
  const a2p = number.a2pStatus ? `, A2P ${number.a2pStatus}` : "";
  return `${number.phoneNumber} (${provider}, ${sms}${a2p})`;
}

function LocationBlock({ detail }: { detail: SmsLocationDetail }) {
  return (
    <div style={{ marginTop: 8 }}>
      <strong>{detail.name || "Unnamed location"}</strong>
      <div className="muted" style={{ fontSize: 13 }}>
        {detail.reason}. Id {detail.id}
      </div>
      {detail.error ? <div className="error">{detail.error}</div> : null}
      <div className="muted" style={{ fontSize: 13 }}>
        A2P: {detail.a2p || "not reported"}
      </div>
      {detail.numbers.length ? (
        <ul style={{ margin: "4px 0 0", paddingLeft: 18, fontSize: 13 }}>
          {detail.numbers.map((number) => (
            <li key={number.phoneNumber}>{numberLine(number)}</li>
          ))}
        </ul>
      ) : (
        <div className="muted" style={{ fontSize: 13 }}>No phone numbers returned.</div>
      )}
    </div>
  );
}

function SmsDiagnostics({ diag }: { diag: SmsDiag | null }) {
  if (!diag) return <p className="muted">Loading GoHighLevel locations...</p>;
  return (
    <div className="stack" style={{ gap: 6 }}>
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>
        Client texts are {diag.clientSendsEnabled || diag.enabled ? "on" : "off"}.
        Sending location: {diag.configuredLocationId || "not set"}.
      </p>
      {diag.error ? <p className="error">{diag.error}</p> : null}
      {diag.configured ? <LocationBlock detail={diag.configured} /> : null}
      {(diag.candidates || []).map((candidate) => (
        <LocationBlock key={candidate.id} detail={candidate} />
      ))}
    </div>
  );
}

function SmsOutcomeDetail({ outcome }: { outcome: SmsOutcome | null }) {
  if (!outcome || (!outcome.delivery && !outcome.fromNumber && !outcome.locationId && !outcome.dnd && !outcome.messageId)) {
    return null;
  }
  return (
    <div className="muted" style={{ fontSize: 13, lineHeight: 1.6 }}>
      {outcome.delivery ? <div>Delivery: {outcome.delivery}</div> : null}
      {outcome.error && outcome.status !== "sent" ? <div>GoHighLevel: {outcome.error}</div> : null}
      {outcome.fromNumber ? <div>From: {outcome.fromNumber}</div> : null}
      {outcome.locationId ? (
        <div>
          Location: {outcome.locationName || "unnamed"} ({outcome.locationId})
        </div>
      ) : null}
      {outcome.dnd ? <div>Contact SMS DND: {outcome.dnd}</div> : null}
      {outcome.messageId ? <div>Message id: {outcome.messageId}</div> : null}
    </div>
  );
}
