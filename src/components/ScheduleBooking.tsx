"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { isWeekdayYmd, slotHasPassed, WEEKDAY_ONLY_ERROR } from "@/lib/scheduling-rules";

type CycleStatus =
  | "not_configured"
  | "inactive"
  | "not_due"
  | "due"
  | "requested"
  | "scheduled"
  | "sent";

type Data = {
  client: { name: string };
  window: { start: string; end: string } | null;
  status: CycleStatus;
  today: string;
  currentTime: string;
  slots: string[];
  blackoutDates: string[];
  videographerBooked: string[];
  videographerOff: string[];
  blockedHalfSlots?: string[];
  blockedFullDays?: string[];
  scheduleMessage?: string | null;
  existingSend: {
    sendDate: string;
    sendTime: string;
    status: string;
    note: string;
  } | null;
  extraRequests: { sendDate: string; sendTime: string; status: string }[];
  extraWindow: { start: string; end: string; note: string } | null;
  missedWindow: { start: string; end: string } | null;
  testLink?: boolean;
};

type Brief = Record<string, string>;

function parseUtc(ymd: string): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}
function dayName(ymd: string): string {
  return parseUtc(ymd).toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" });
}
function dayNumber(ymd: string): string {
  return parseUtc(ymd).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}
function longDate(ymd: string): string {
  return parseUtc(ymd).toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  });
}
function slotLabel(hhmm: string): string {
  const h = Number(hhmm.split(":")[0]);
  const period = h >= 12 ? "PM" : "AM";
  const hour12 = h % 12 === 0 ? 12 : h % 12;
  return `${hour12} ${period}`;
}
function daysBetween(start: string, end: string): string[] {
  const out: string[] = [];
  let cur = parseUtc(start);
  const last = parseUtc(end);
  while (cur.getTime() <= last.getTime()) {
    out.push(cur.toISOString().slice(0, 10));
    cur = new Date(cur.getTime() + 24 * 60 * 60 * 1000);
  }
  return out;
}

const STATUS_HEADLINE: Record<string, string> = {
  requested: "Your request is in",
  planned: "You're booked",
  scheduled: "You're booked",
  sent: "This production has shipped",
};

// Booking UI for a production slot, parameterized by which API resolves the
// caller's client (schedule_token or dashboard_token — same booking rules
// either way, see src/lib/scheduling.ts).
export function ScheduleBooking({ apiPath }: { apiPath: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [mode, setMode] = useState<"window" | "extra">("window");
  const [pick, setPick] = useState<{ date: string; time: string } | null>(null);
  const [extraDate, setExtraDate] = useState("");
  const [extraTime, setExtraTime] = useState("");
  const [duration, setDuration] = useState<"half" | "full">("half");
  const [brief, setBrief] = useState<Brief>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState<BriefFieldErrors>({});
  const [extraSent, setExtraSent] = useState(false);
  // Set when a client with both an invited window and an open cadence window
  // chooses to go book the cadence one instead. The invitation leads by
  // default, so this is the only way past it.
  const [viewCadence, setViewCadence] = useState(false);
  const briefRef = useRef<HTMLDivElement | null>(null);

  const set = (key: string, value: string) => {
    setBrief((b) => ({ ...b, [key]: value }));
    setFieldErrors((current) => {
      if (!current[key as keyof BriefFieldErrors]) return current;
      const next = { ...current };
      delete next[key as keyof BriefFieldErrors];
      return next;
    });
  };

  async function load() {
    try {
      const res = await fetch(apiPath);
      if (!res.ok) {
        setNotFound(true);
        return;
      }
      setLoadFailed(false);
      setData(await res.json());
    } catch {
      setLoadFailed(true);
    }
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiPath]);

  const days = useMemo(
    () => (data?.window ? daysBetween(data.window.start, data.window.end) : []),
    [data]
  );
  // The one-off flow picks days out of the window an admin entered, never the
  // client's cadence window. When there's no invited window the client is
  // asking off their own bat, so there's nothing to bound them to and they get
  // the open date field instead.
  const extraDays = useMemo(
    () =>
      data?.extraWindow
        ? daysBetween(data.extraWindow.start, data.extraWindow.end).filter(isWeekdayYmd)
        : [],
    [data]
  );
  const extraDateWeekend = extraDate !== "" && !isWeekdayYmd(extraDate);
  const blackout = useMemo(
    () =>
      new Set([
        ...(data?.blackoutDates || []),
        ...(data?.videographerBooked || []),
        ...(data?.videographerOff || []),
      ]),
    [data]
  );

  function isPastSlot(date: string, time: string): boolean {
    if (!data) return false;
    return slotHasPassed(date, time, data.today, data.currentTime);
  }

  function crewBlocks(date: string, time: string): boolean {
    return (data?.blockedHalfSlots || []).includes(`${date}|${time}`);
  }

  function fullDayBlocked(date: string): boolean {
    return Boolean(date) && (data?.blockedFullDays || []).includes(date);
  }

  function choose(date: string, time: string) {
    setPick({ date, time });
    setError("");
    setTimeout(() => briefRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
  }

  function startExtraRequest() {
    setMode("extra");
    setExtraSent(false);
    setExtraDate("");
    setExtraTime("");
    setDuration("half");
    setBrief({});
    setError("");
  }

  async function submit() {
    const chosen = mode === "extra" ? { date: extraDate, time: extraTime } : pick;
    if (!chosen?.date || !chosen?.time) return;
    if (mode === "extra" && !isWeekdayYmd(chosen.date)) {
      setError(WEEKDAY_ONLY_ERROR);
      return;
    }
    if (data?.scheduleMessage) {
      setError(data.scheduleMessage);
      return;
    }
    if (duration === "full" && fullDayBlocked(chosen.date)) {
      setError("That day isn't open for a full day. Pick a four-hour start, or another day.");
      return;
    }
    if (crewBlocks(chosen.date, chosen.time)) {
      setError("That time isn't available. Please pick another.");
      return;
    }
    const missing: BriefFieldErrors = {};
    if (!(brief.locations || "").trim()) {
      missing.locations = "Add the production location so the crew knows where to go.";
    }
    if (!(brief.onsiteContactName || "").trim()) {
      missing.onsiteContactName = "Add an on-site contact name.";
    }
    if (!(brief.onsiteContactPhone || "").trim()) {
      missing.onsiteContactPhone = "Add a phone number the crew can reach.";
    }
    if (missing.locations || missing.onsiteContactName || missing.onsiteContactPhone) {
      setFieldErrors(missing);
      setError("Add the location and on-site contact before booking.");
      briefRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    setFieldErrors({});
    setSaving(true);
    setError("");
    const res = await fetch(apiPath, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...(mode === "extra" ? { mode: "extra" } : {}),
        date: chosen.date,
        time: chosen.time,
        duration,
        note: brief.additionalNotes || "",
        brief,
      }),
    });
    setSaving(false);
    if (!res.ok) {
      const b = await res.json().catch(() => ({}));
      setError(b.error || "Could not book that slot.");
      briefRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    if (mode === "extra") {
      setExtraSent(true);
      setExtraDate("");
      setExtraTime("");
    }
    load();
  }

  if (notFound) {
    return (
      <div className="sched-notice">
        <h1 className="h1">Link not found</h1>
        <p className="muted">
          This scheduling link isn&apos;t valid anymore. Reach out to your account
          manager for a fresh one.
        </p>
      </div>
    );
  }
  if (!data) {
    if (loadFailed) {
      return (
        <div className="sched-notice">
          <h1 className="h1">Network error</h1>
          <p className="muted">Check your connection and try again.</p>
        </div>
      );
    }
    return <p className="muted">Loading your calendar...</p>;
  }

  if (mode === "extra") {
    return (
      <div className="stack">
        <TestLinkNote show={data.testLink} />
        <div className="sched-hero">
          <p className="eyebrow">{data.client.name}</p>
          <h1 className="h1">
            {data.missedWindow
              ? "Let's still find a day"
              : data.extraWindow
                ? "Let's schedule a production"
                : "Schedule a production"}
          </h1>
          {data.missedWindow ? (
            <MissedWindowNote window={data.missedWindow} />
          ) : null}
          <p className="sched-sub">
            {data.extraWindow ? (
              <>
                Pick any weekday from{" "}
                <strong>
                  {dayNumber(data.extraWindow.start)} – {dayNumber(data.extraWindow.end)}
                </strong>
                . {data.extraWindow.note}
              </>
            ) : (
              "Pick a date below and tell us about it."
            )}
          </p>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => setMode("window")}
          >
            ← Back
          </button>
        </div>

        <ProductionSchedulingReminder />

        {data.scheduleMessage ? <p className="error">{data.scheduleMessage}</p> : null}

        {data.extraRequests.length > 0 ? (
          <div className="sched-notice">
            <p className="muted" style={{ margin: 0 }}>
              You already have {data.extraRequests.length === 1 ? "an open request" : "open requests"}
              {": "}
              {data.extraRequests
                .map(
                  (r) =>
                    `${longDate(r.sendDate)}${r.sendTime ? ` · ${slotLabel(r.sendTime)}` : ""}`
                )
                .join(", ")}
              . Your account manager will confirm shortly.
            </p>
          </div>
        ) : null}

        {extraSent ? (
          <div className="sched-confirmed">
            <div className="sched-confirmed-check">✓</div>
            <h1 className="h1">Your request is in</h1>
            <p className="muted">Your account manager will confirm shortly.</p>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ marginTop: 12 }}
              onClick={startExtraRequest}
            >
              Request another
            </button>
          </div>
        ) : (
          <div ref={briefRef} className="brief stack">
            {data.extraWindow ? (
              <div className="sched-grid-card">
                <div
                  className="sched-grid"
                  style={{
                    gridTemplateColumns: `72px repeat(${extraDays.length}, 1fr)`,
                  }}
                >
                  <div className="sched-corner" />
                  {extraDays.map((d) => {
                    const off =
                      blackout.has(d) ||
                      d < data.today ||
                      data.slots.every((slot) => crewBlocks(d, slot));
                    return (
                      <div key={d} className={`sched-daycol ${off ? "is-off" : ""}`}>
                        <span className="sched-dow">{dayName(d)}</span>
                        <span className="sched-date">{dayNumber(d)}</span>
                      </div>
                    );
                  })}
                  {data.slots.map((slot) => (
                    <div key={slot} className="sched-row-contents">
                      <div className="sched-timelabel">{slotLabel(slot)}</div>
                      {extraDays.map((d) => {
                        const off = blackout.has(d) || isPastSlot(d, slot) || crewBlocks(d, slot);
                        const selected = extraDate === d && extraTime === slot;
                        return (
                          <button
                            key={d + slot}
                            type="button"
                            className={`sched-slot ${selected ? "is-selected" : ""}`}
                            disabled={off}
                            aria-pressed={selected}
                            aria-label={`${longDate(d)} at ${slotLabel(slot)}`}
                            onClick={() => {
                              setExtraDate(d);
                              setExtraTime(slot);
                              setError("");
                            }}
                          >
                            {selected ? "✓" : ""}
                          </button>
                        );
                      })}
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="rev-form-grid">
                <div className="field">
                  <label htmlFor="sched-extra-date">Date</label>
                  <input
                    id="sched-extra-date"
                    type="date"
                    min={data.today}
                    value={extraDate}
                    aria-invalid={extraDateWeekend || undefined}
                    onChange={(e) => {
                      setExtraDate(e.target.value);
                      setError("");
                    }}
                  />
                  {extraDateWeekend ? (
                    <p className="error" role="alert">
                      {WEEKDAY_ONLY_ERROR}
                    </p>
                  ) : null}
                </div>
                <div className="field">
                  <label htmlFor="sched-extra-time">Start time</label>
                  <select
                    id="sched-extra-time"
                    className="select-clean"
                    value={extraTime}
                    onChange={(e) => setExtraTime(e.target.value)}
                  >
                    <option value="">Select one</option>
                    {data.slots.map((slot) =>
                      extraDate && crewBlocks(extraDate, slot) ? null : (
                        <option key={slot} value={slot}>
                          {slotLabel(slot)}
                        </option>
                      )
                    )}
                  </select>
                </div>
              </div>
            )}

            {extraDate && extraTime ? (
              <div className="brief-selected">
                <div>
                  <span className="brief-selected-label">Booking</span>
                  <strong>
                    {longDate(extraDate)} · {slotLabel(extraTime)}
                  </strong>
                </div>
              </div>
            ) : null}

            <div className="brief-duration">
              <span className="brief-duration-label">Production length</span>
              <div className="brief-duration-opts">
                <button
                  type="button"
                  className={`brief-dur ${duration === "half" ? "is-on" : ""}`}
                  onClick={() => setDuration("half")}
                >
                  4 hours
                </button>
                <button
                  type="button"
                  className={`brief-dur ${duration === "full" ? "is-on" : ""}`}
                  disabled={
                    (extraDate === data.today && "09:00" <= data.currentTime) ||
                    fullDayBlocked(extraDate)
                  }
                  onClick={() => {
                    setDuration("full");
                    setExtraTime("09:00");
                  }}
                >
                  Full day
                </button>
              </div>
              <span className="brief-duration-note">
                {duration === "full"
                  ? "Full day runs 9:00 AM to 5:30 PM."
                  : "Four hours from your selected start time."}{" "}
                All productions must finish by 5:30 PM.
              </span>
            </div>

            <p className="brief-intro muted">
              A videographer typically arrives 15 to 30 minutes early for setup. Only
              the location and on-site contact are required. Everything else just
              helps us plan the production.
            </p>

            {error ? <p className="error" role="alert">{error}</p> : null}

            <BriefFields brief={brief} set={set} errors={fieldErrors} />

            <div className="brief-submit">
              <button
                type="button"
                className="btn"
                disabled={saving || !extraDate || !extraTime || extraDateWeekend}
                onClick={submit}
              >
                {saving ? "Requesting..." : "Send request"}
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  const canBook = data.status === "due" || data.status === "not_due";

  if (!canBook && data.existingSend) {
    const s = data.existingSend;
    return (
      <>
        <p className="eyebrow">{data.client.name}</p>
        <div className="sched-confirmed">
          <div className="sched-confirmed-check">✓</div>
          <h1 className="h1">{STATUS_HEADLINE[s.status] || "Scheduled"}</h1>
          <p className="sched-confirmed-when">
            {longDate(s.sendDate)}
            {s.sendTime ? ` · ${slotLabel(s.sendTime)}` : ""}
          </p>
          {s.status === "requested" ? (
            <p className="muted">
              We&apos;ve got your details. Your account manager will confirm shortly.
            </p>
          ) : null}
        </div>

        <ProductionSchedulingReminder />

        <ExtraRequestLink onClick={startExtraRequest} openWindow={data.extraWindow} />

        <div className="sched-referral">
          <p className="sched-referral-eyebrow">Did you know?</p>
          <h2 className="sched-referral-title">Get paid to send business our way</h2>
          <p className="sched-referral-text">
            Know a company that could use better marketing? Refer them to the Empire
            Partner Program. We handle the consultation, onboarding, and all the work,
            and you earn a recurring share for the lifetime of the client.
          </p>

          <div className="sched-referral-stats">
            <div className="sched-referral-stat">
              <span className="sched-referral-num">5%</span>
              <span className="sched-referral-lbl">Revenue share on every referral</span>
            </div>
            <div className="sched-referral-stat">
              <span className="sched-referral-num">$5K</span>
              <span className="sched-referral-lbl">Average earned per referral</span>
            </div>
            <div className="sched-referral-stat">
              <span className="sched-referral-num">No cap</span>
              <span className="sched-referral-lbl">Refer as many as you want</span>
            </div>
          </div>

          <div className="sched-referral-how">
            <span>1. Refer a business</span>
            <span>2. We do the work</span>
            <span>3. You get paid, automatically</span>
          </div>

          <a
            className="sched-referral-btn"
            href="https://www.marketingempiregroup.com/empire-partner-program?rc=test-site"
            target="_blank"
            rel="noopener noreferrer"
          >
            Become a partner
          </a>
          <p className="sched-referral-fine">
            Recurring commissions for the life of the client. Join 50+ active partners.
          </p>
        </div>
      </>
    );
  }

  // A window an admin entered by hand is a deliberate ask, so it leads the
  // screen over anything generated from the cadence. It used to lose twice: a
  // client with no cadence was told "scheduling isn't open yet" directly above
  // the invitation, and a client who also had a cadence window got that
  // window's dates instead of the requested ones. Inactive still loses,
  // because the server refuses those bookings outright and there'd be nothing
  // behind the invitation.
  if (data.extraWindow && data.status !== "inactive" && !viewCadence) {
    return (
      <div className="sched-notice">
        <p className="eyebrow">{data.client.name}</p>
        <h1 className="h1">Let&apos;s schedule a production</h1>
        <p className="muted">
          Pick any weekday from{" "}
          <strong>
            {dayNumber(data.extraWindow.start)} – {dayNumber(data.extraWindow.end)}
          </strong>
          , then tell us a bit about the shoot.
          {data.extraWindow.note ? ` ${data.extraWindow.note}` : ""}
        </p>
        <div style={{ marginTop: 16 }}>
          <button className="btn" onClick={startExtraRequest}>
            Pick a day
          </button>
        </div>
        {canBook && data.window ? (
          <p className="sched-hint muted" style={{ marginTop: 16 }}>
            Looking to book your regular production?{" "}
            <button
              type="button"
              onClick={() => setViewCadence(true)}
              style={{
                background: "none",
                border: "none",
                padding: 0,
                font: "inherit",
                color: "inherit",
                textDecoration: "underline",
                cursor: "pointer",
              }}
            >
              Book that instead
            </button>
            .
          </p>
        ) : null}
      </div>
    );
  }

  if (data.missedWindow && data.status !== "inactive" && !viewCadence) {
    return (
      <div className="sched-notice">
        <p className="eyebrow">{data.client.name}</p>
        <h1 className="h1">Your production window has passed</h1>
        <MissedWindowNote window={data.missedWindow} />
        <div style={{ marginTop: 16 }}>
          <button className="btn" onClick={startExtraRequest}>
            Pick a new day
          </button>
        </div>
        {canBook && data.window ? (
          <p className="sched-hint muted" style={{ marginTop: 16 }}>
            Or book your next regular window,{" "}
            <strong>
              {dayNumber(data.window.start)} – {dayNumber(data.window.end)}
            </strong>
            .{" "}
            <button
              type="button"
              onClick={() => setViewCadence(true)}
              style={{
                background: "none",
                border: "none",
                padding: 0,
                font: "inherit",
                color: "inherit",
                textDecoration: "underline",
                cursor: "pointer",
              }}
            >
              Book that instead
            </button>
            .
          </p>
        ) : null}
      </div>
    );
  }

  if (data.status === "not_configured" || data.status === "inactive") {
    return (
      <div className="sched-notice">
        <p className="eyebrow">{data.client.name}</p>
        <h1 className="h1">Scheduling isn&apos;t open yet</h1>
        <p className="muted">
          There&apos;s no production window open for you right now. Your account
          manager will reach out when it&apos;s time to book the next one.
        </p>
        {data.status === "not_configured" ? (
          <ExtraRequestLink onClick={startExtraRequest} openWindow={data.extraWindow} />
        ) : null}
      </div>
    );
  }

  if (!data.window) return <p className="muted">No window available.</p>;

  return (
    <div className="stack">
      <TestLinkNote show={data.testLink} />
      <div className="sched-hero">
        <p className="eyebrow">{data.client.name}</p>
        <h1 className="h1">Book your next production</h1>
        <p className="sched-sub">
          Pick a date and start time, then tell us a bit about the production. Choose any
          weekday from{" "}
          <strong>
            {dayNumber(data.window.start)} – {dayNumber(data.window.end)}
          </strong>
          , with four-hour start times from 9 AM to 1 PM.
        </p>
      </div>

      <ProductionSchedulingReminder />

      {data.scheduleMessage ? <p className="error">{data.scheduleMessage}</p> : null}

      <div className="sched-grid-card">
        <div
          className="sched-grid"
          style={{ gridTemplateColumns: `72px repeat(${days.length}, 1fr)` }}
        >
          <div className="sched-corner" />
          {days.map((d) => {
            const off =
              blackout.has(d) ||
              d < data.today ||
              data.slots.every((slot) => crewBlocks(d, slot));
            return (
              <div key={d} className={`sched-daycol ${off ? "is-off" : ""}`}>
                <span className="sched-dow">{dayName(d)}</span>
                <span className="sched-date">{dayNumber(d)}</span>
              </div>
            );
          })}
          {data.slots.map((slot) => (
            <div key={slot} className="sched-row-contents">
              <div className="sched-timelabel">{slotLabel(slot)}</div>
              {days.map((d) => {
                const off = blackout.has(d) || isPastSlot(d, slot) || crewBlocks(d, slot);
                const selected = pick?.date === d && pick?.time === slot;
                return (
                  <button
                    key={d + slot}
                    type="button"
                    className={`sched-slot ${selected ? "is-selected" : ""}`}
                    disabled={off}
                    aria-pressed={selected}
                    aria-label={`${longDate(d)} at ${slotLabel(slot)}`}
                    onClick={() => choose(d, slot)}
                  >
                    {selected ? "✓" : ""}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      {pick ? (
        <div ref={briefRef} className="brief stack">
          <div className="brief-selected">
            <div>
              <span className="brief-selected-label">Booking</span>
              <strong>
                {longDate(pick.date)} · {slotLabel(pick.time)}
              </strong>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setPick(null);
                setDuration("half");
              }}
            >
              Change slot
            </button>
          </div>

          <div className="brief-duration">
            <span className="brief-duration-label">Production length</span>
            <div className="brief-duration-opts">
              <button
                type="button"
                className={`brief-dur ${duration === "half" ? "is-on" : ""}`}
                onClick={() => setDuration("half")}
              >
                4 hours
              </button>
              <button
                type="button"
                className={`brief-dur ${duration === "full" ? "is-on" : ""}`}
                disabled={
                  (pick.date === data.today && "09:00" <= data.currentTime) ||
                  fullDayBlocked(pick.date)
                }
                onClick={() => {
                  setDuration("full");
                  setPick((current) =>
                    current ? { ...current, time: "09:00" } : current
                  );
                }}
              >
                Full day
              </button>
            </div>
            <span className="brief-duration-note">
              {duration === "full"
                ? "Full day runs 9:00 AM to 5:30 PM."
                : "Four hours from your selected start time."}{" "}
              All productions must finish by 5:30 PM.
            </span>
          </div>

          <p className="brief-intro muted">
            A videographer typically arrives 15 to 30 minutes early for setup. Only
            the location and on-site contact are required. Everything else just
            helps us plan the production.
          </p>

          {error ? <p className="error" role="alert">{error}</p> : null}

          <BriefFields brief={brief} set={set} errors={fieldErrors} />

          <div className="brief-submit">
            <button type="button" className="btn" disabled={saving} onClick={submit}>
              {saving ? "Requesting..." : "Request this slot"}
            </button>
            <span className="muted">
              {longDate(pick.date)} · {slotLabel(pick.time)}
            </span>
          </div>
        </div>
      ) : (
        <p className="sched-hint muted">Tap a slot above to get started.</p>
      )}

      <ExtraRequestLink onClick={startExtraRequest} openWindow={data.extraWindow} />
    </div>
  );
}

function TestLinkNote({ show }: { show?: boolean }) {
  if (!show) return null;
  return (
    <div className="sched-disclaimer" role="status">
      <p style={{ margin: 0 }}>
        Test link. This is the real scheduling page. Nothing you submit here
        books a production.
      </p>
    </div>
  );
}

// The five sections every production booking form asks for, shared by the
// regular window-booking flow and the out-of-cycle request flow so the two
// never drift apart.
type BriefFieldErrors = Partial<
  Record<"locations" | "onsiteContactName" | "onsiteContactPhone", string>
>;

function BriefFields({
  brief,
  set,
  errors,
}: {
  brief: Brief;
  set: (key: string, value: string) => void;
  errors: BriefFieldErrors;
}) {
  return (
    <>
      <BriefSection num="01" title="Essential details">
        <div className="field">
          <label htmlFor="brief-locations">Production location(s) <span className="req">required</span></label>
          <textarea
            id="brief-locations"
            required
            aria-required="true"
            aria-invalid={Boolean(errors.locations)}
            aria-describedby={errors.locations ? "brief-locations-error" : undefined}
            value={brief.locations || ""}
            onChange={(e) => set("locations", e.target.value)}
            placeholder="Full address (business or residential). List every location, in order, if there's more than one."
          />
          {errors.locations ? (
            <p id="brief-locations-error" className="field-error" role="alert">{errors.locations}</p>
          ) : null}
        </div>
        <div className="rev-form-grid">
          <div className="field">
            <label htmlFor="brief-contact-name">On-site contact name <span className="req">required</span></label>
            <input
              id="brief-contact-name"
              required
              aria-required="true"
              aria-invalid={Boolean(errors.onsiteContactName)}
              aria-describedby={errors.onsiteContactName ? "brief-contact-name-error" : undefined}
              value={brief.onsiteContactName || ""}
              onChange={(e) => set("onsiteContactName", e.target.value)}
              placeholder="Who the crew asks for"
            />
            {errors.onsiteContactName ? (
              <p id="brief-contact-name-error" className="field-error" role="alert">{errors.onsiteContactName}</p>
            ) : null}
          </div>
          <div className="field">
            <label htmlFor="brief-contact-phone">On-site contact phone <span className="req">required</span></label>
            <input
              id="brief-contact-phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              required
              aria-required="true"
              aria-invalid={Boolean(errors.onsiteContactPhone)}
              aria-describedby={errors.onsiteContactPhone ? "brief-contact-phone-error" : undefined}
              value={brief.onsiteContactPhone || ""}
              onChange={(e) => set("onsiteContactPhone", e.target.value)}
              placeholder="Reachable on production day"
            />
            {errors.onsiteContactPhone ? (
              <p id="brief-contact-phone-error" className="field-error" role="alert">{errors.onsiteContactPhone}</p>
            ) : null}
          </div>
        </div>
      </BriefSection>

      <BriefSection num="02" title="Access & environment">
        <div className="rev-form-grid">
          <div className="field">
            <label>Location on production day</label>
            <select
              className="select-clean"
              value={brief.locationState || ""}
              onChange={(e) => set("locationState", e.target.value)}
            >
              <option value="">Select one</option>
              <option>Clean & camera-ready</option>
              <option>Busy / active during filming</option>
              <option>Both / mixed</option>
            </select>
          </div>
          <div className="field">
            <label>Power access on site?</label>
            <select
              className="select-clean"
              value={brief.powerAccess || ""}
              onChange={(e) => set("powerAccess", e.target.value)}
            >
              <option value="">Select one</option>
              <option>Yes, power available</option>
              <option>No / unsure</option>
            </select>
          </div>
          <div className="field">
            <label>Time restrictions</label>
            <input
              value={brief.timeRestrictions || ""}
              onChange={(e) => set("timeRestrictions", e.target.value)}
              placeholder="Any times we should work around"
            />
          </div>
          <div className="field">
            <label>Parking</label>
            <input
              value={brief.parking || ""}
              onChange={(e) => set("parking", e.target.value)}
              placeholder="Where the crew should park"
            />
          </div>
        </div>
      </BriefSection>

      <BriefSection num="03" title="People & permissions">
        <div className="field">
          <label>Who will be on camera or on site?</label>
          <input
            value={brief.onCameraPeople || ""}
            onChange={(e) => set("onCameraPeople", e.target.value)}
            placeholder="Names of anyone who'll be around, so we know who to expect"
          />
        </div>
        <div className="rev-form-grid">
          <div className="field">
            <label>Everyone on site is okay being filmed?</label>
            <select
              className="select-clean"
              value={brief.participantsConsent || ""}
              onChange={(e) => set("participantsConsent", e.target.value)}
            >
              <option value="">Select one</option>
              <option>Yes</option>
              <option>Some</option>
              <option>Not sure yet</option>
            </select>
          </div>
          <div className="field">
            <label>Customers being filmed?</label>
            <select
              className="select-clean"
              value={brief.mediaRelease || ""}
              onChange={(e) => set("mediaRelease", e.target.value)}
            >
              <option value="">Select one</option>
              <option>Yes, releases signed</option>
              <option>Yes, not signed yet</option>
              <option>No customers on camera</option>
            </select>
          </div>
          <div className="field">
            <label>Filming on private property?</label>
            <select
              className="select-clean"
              value={brief.propertyApproval || ""}
              onChange={(e) => set("propertyApproval", e.target.value)}
            >
              <option value="">Select one</option>
              <option>Yes, approved</option>
              <option>Yes, approval pending</option>
              <option>No</option>
            </select>
          </div>
        </div>
      </BriefSection>

      <BriefSection num="04" title="Safety compliance">
        <p className="brief-intro muted" style={{ margin: 0 }}>
          As we prepare for this production, please inform us of any specific OSHA
          regulations or safety gear required for your industry (hard hats, high
          visibility vests, etc). It&rsquo;s crucial that both our team and yours adhere
          to all safety guidelines to ensure a smooth and secure production process.
        </p>
        <div className="field">
          <label>Required safety gear or regulations</label>
          <input
            value={brief.safetyCompliance || ""}
            onChange={(e) => set("safetyCompliance", e.target.value)}
            placeholder="e.g. hard hats, hi-vis vests, steel-toe boots, site check-in"
          />
        </div>
      </BriefSection>

      <BriefSection num="05" title="Anything you'd like us to capture?">
        <div className="field">
          <label>Shots or moments you&rsquo;d like</label>
          <textarea
            value={brief.captureRequests || ""}
            onChange={(e) => set("captureRequests", e.target.value)}
            placeholder="Optional. A specific service, product, space, or team member you'd love to see featured."
          />
        </div>
        <div className="field">
          <label>Any offers or promotions to highlight?</label>
          <input
            value={brief.offersPromotions || ""}
            onChange={(e) => set("offersPromotions", e.target.value)}
            placeholder="Optional. A current deal, promo, or seasonal offer you want featured."
          />
        </div>
        <div className="field">
          <label>Anything we should avoid?</label>
          <input
            value={brief.avoidRequests || ""}
            onChange={(e) => set("avoidRequests", e.target.value)}
            placeholder="Optional. Areas, people, or details to keep off camera."
          />
        </div>
        <div className="field">
          <label>Anything else we should know?</label>
          <textarea
            value={brief.additionalNotes || ""}
            onChange={(e) => set("additionalNotes", e.target.value)}
            placeholder="Optional. Anything that helps the production go smoothly."
          />
        </div>
      </BriefSection>
    </>
  );
}

// Standing cancel / reschedule policy shown on client-facing production
// schedule pages (share link and dashboard schedule tab).
function ProductionSchedulingReminder() {
  return (
    <aside className="sched-policy" aria-label="Production Scheduling Reminder">
      <h2 className="sched-policy-title">Production Scheduling Reminder</h2>
      <p>
        To protect reserved production time and keep your content schedule on
        track, please provide at least 48 hours&apos; notice if you need to
        cancel or reschedule a confirmed video or photography shoot.
      </p>
      <p>
        Cancellations or rescheduling requests made within 48 hours of the
        scheduled shoot will count toward your contracted production allotment.
        If an additional production is needed to replace the canceled shoot, it
        can be scheduled at the applicable production rate and is subject to
        crew availability.
      </p>
      <p>
        Because production shoots provide many of the creative assets used to
        fulfill your upcoming content deliverables, late cancellations may also
        impact the timing, variety, or availability of content. Our team will
        make every reasonable effort to minimize disruption using available
        assets.
      </p>
      <p>
        Thank you for helping us keep production and your content calendar on
        schedule.
      </p>
    </aside>
  );
}

// Shown when the dates we asked them to pick from have already passed. The
// booking form still works; this is the reason the shoot will land later than
// the social/video calendar assumed.
function MissedWindowNote({ window }: { window: { start: string; end: string } }) {
  return (
    <div className="sched-disclaimer">
      <p>
        You missed your allocated production window (
        <strong>
          {longDate(window.start)} – {longDate(window.end)}
        </strong>
        ), but we&apos;d still love to accommodate a production.
      </p>
      <p>
        Because this wasn&apos;t scheduled in time, it will affect the timing of
        your social and video content.
      </p>
    </div>
  );
}

// The persistent secondary entry point into the out-of-cycle flow. Shown on
// every screen where a client is otherwise in good standing, so falling
// behind on the regular cadence is never the only way to get a shoot booked.
function ExtraRequestLink({
  onClick,
  openWindow,
}: {
  onClick: () => void;
  openWindow?: { start: string; end: string } | null;
}) {
  if (openWindow) {
    return (
      <div className="sched-notice" style={{ cursor: "pointer" }} onClick={onClick}>
        <p style={{ margin: 0, fontWeight: 600 }}>
          We&apos;d like to schedule a production with you
        </p>
        <p className="muted" style={{ margin: "4px 0 0" }}>
          Any weekday from {dayNumber(openWindow.start)} – {dayNumber(openWindow.end)}. Tap
          to pick a day.
        </p>
      </div>
    );
  }
  return (
    <p className="sched-hint muted" style={{ marginTop: 8 }}>
      None of these times work for you?{" "}
      <button
        type="button"
        onClick={onClick}
        style={{
          background: "none",
          border: "none",
          padding: 0,
          font: "inherit",
          color: "inherit",
          textDecoration: "underline",
          cursor: "pointer",
        }}
      >
        Click here to request a different time
      </button>
      .
    </p>
  );
}

function BriefSection({
  num,
  title,
  children,
}: {
  num: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="card card-pad stack brief-section">
      <div className="brief-head">
        <span className="brief-num">{num}</span>
        <h2 className="brief-title">{title}</h2>
      </div>
      {children}
    </section>
  );
}
