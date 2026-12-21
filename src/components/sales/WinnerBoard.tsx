"use client";
import { useEffect, useRef, useState } from "react";
import { rankedReps, type BoardMetric } from "@/lib/sales/ranking";
import {
  REP_KPI_TARGETS,
  TIME_ZONE,
  pacificDay,
  type SalesData,
  type SalesRow,
} from "@/lib/sales/model";
const metrics: { key: BoardMetric; label: string; unit: string }[] = [
  { key: "wonValue", label: "Sales value", unit: "won opportunity value" },
  { key: "dials", label: "Calls", unit: "outbound calls" },
  { key: "booked", label: "Discoveries", unit: "scheduled Discoveries" },
  { key: "wonCount", label: "Wins", unit: "closed-won deals" },
];
const money = (v: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(v);
const initials = (name: string) =>
  name
    .split(" ")
    .map((n) => n[0])
    .join("");
function Trophy() {
  return (
    <svg viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <path
        d="M10 5h12v8a6 6 0 0 1-12 0V5Z"
        stroke="currentColor"
        strokeWidth="1.6"
      />
      <path
        d="M10 7H5v4a6 6 0 0 0 6 6m11-10h5v4a6 6 0 0 1-6 6M16 19v7m-5 1h10"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}
function Ring({
  value,
  target,
  label,
}: {
  value: number | null;
  target: number;
  label: string;
}) {
  const percentage = value === null ? 0 : Math.min(100, (value / target) * 100);
  return (
    <div className="arena-ring-stat">
      <div
        className={`arena-ring ${value !== null && value >= target ? "complete" : ""}`}
        style={{ "--ring-progress": `${percentage}%` } as React.CSSProperties}
        aria-label={`${label}: ${value === null ? "unavailable" : `${value} of ${target}`}`}
      >
        <strong>{value === null ? "—" : value.toLocaleString()}</strong>
        <span>/ {target.toLocaleString()}</span>
      </div>
      <p>{label}</p>
      <small>
        {value === null
          ? "Data unavailable"
          : value >= target
            ? "Goal complete"
            : `${target - value} to go`}
      </small>
    </div>
  );
}
export function WinnerBoard({
  data,
  rows,
  fullContract = false,
}: {
  data: SalesData;
  rows: SalesRow[];
  fullContract?: boolean;
}) {
  const [metric, setMetric] = useState<BoardMetric>("wonValue"),
    [selected, setSelected] = useState<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const ranked = rankedReps(rows, data.available, metric),
    base = metrics.find((m) => m.key === metric)!,
    category =
      metric === "wonValue" && fullContract
        ? { ...base, unit: "full contract value" }
        : base;
  const focus = rows.find((r) => r.rep.slug === selected);
  useEffect(() => {
    if (selected && !dialog.current?.open) dialog.current?.showModal();
    if (!selected && dialog.current?.open) dialog.current?.close();
  }, [selected]);
  const single = data.range.days.length === 1;
  const month = new Intl.DateTimeFormat("en-US", {
    timeZone: TIME_ZONE,
    month: "long",
  }).format(new Date(data.range.monthStart));
  const monthToDate =
    !single &&
    data.range.start === data.range.monthStart &&
    data.range.days.at(-1) === pacificDay(new Date());
  const period = single
    ? data.range.days[0]
    : monthToDate
      ? `${month} ${data.range.days[0].slice(0, 4)}`
      : `${data.range.days[0]} — ${data.range.days.at(-1)}`;
  const leader = ranked[0];
  const hasWinner = leader?.rank === 1;
  const tied = hasWinner && ranked.filter((r) => r.rank === 1).length > 1;
  const achievements = rows.flatMap(({ rep, current }) => [
    ...(data.available.calls &&
    rep.userId &&
    single &&
    current.dials >= REP_KPI_TARGETS.dailyCalls
      ? [{ rep, label: "50-call club" }]
      : []),
    ...(data.available.appointments &&
    current.weeklyBooked !== null &&
    current.weeklyBooked >= REP_KPI_TARGETS.weeklyDiscoveries
      ? [{ rep, label: "Weekly Discovery goal complete" }]
      : []),
    ...(data.available.appointments &&
    current.monthlyBooked !== null &&
    current.monthlyBooked >= REP_KPI_TARGETS.monthlyDiscoveries
      ? [{ rep, label: "Discovery goal complete" }]
      : []),
    ...(current.monthlyProposals !== null &&
    current.monthlyProposals >= REP_KPI_TARGETS.monthlyProposals
      ? [{ rep, label: "Proposal goal complete" }]
      : []),
    ...(data.available.opportunities &&
    rep.userId &&
    current.monthlyWonCount >= REP_KPI_TARGETS.monthlyWonDeals
      ? [{ rep, label: "Monthly wins unlocked" }]
      : []),
    ...(data.available.opportunities &&
    rep.userId &&
    current.monthlyWonCount >= REP_KPI_TARGETS.monthlyWonDealsStretch
      ? [{ rep, label: "Stretch wins unlocked" }]
      : []),
    ...(data.available.opportunities &&
    rep.userId &&
    current.monthlyWon >= REP_KPI_TARGETS.monthlyRevenueMin
      ? [{ rep, label: "Monthly revenue min unlocked" }]
      : []),
  ]);
  function card(entry: (typeof ranked)[number], index: number) {
    const { row, value, rank } = entry;
    const champion = rank === 1;
    return (
      <button
        className={`arena-podium-card arena-place-${index + 1} ${champion ? "arena-champion" : ""}`}
        key={row.rep.slug}
        onClick={() => setSelected(row.rep.slug)}
        aria-label={`Open ${row.rep.name} spotlight, ${value === null ? "data unavailable" : `${metric === "wonValue" ? money(value) : value} ${category.unit}`}`}
      >
        <span className="arena-podium-position">
          {rank
            ? `${champion ? "★" : "#"} ${rank}${champion && tied ? " · tied" : ""}`
            : "—"}
        </span>
        <span className="arena-avatar" data-rep={row.rep.slug}>
          {initials(row.rep.name)}
          {champion && (
            <i>
              <Trophy />
            </i>
          )}
        </span>
        <strong className="arena-rep-name">{row.rep.name}</strong>
        <span className="arena-rep-role">{row.rep.role}</span>
        <strong className="arena-score">
          {value === null
            ? "—"
            : metric === "wonValue"
              ? money(value)
              : value.toLocaleString()}
        </strong>
        <span className="arena-score-unit">
          {value === null ? "Data unavailable" : category.unit}
        </span>
        <span className="arena-spotlight-link">
          Rep spotlight <span>↗</span>
        </span>
      </button>
    );
  }
  return (
    <section
      className={`arena-board ${hasWinner ? "" : "arena-no-leader"}`}
      aria-label="Interactive rep winner board"
    >
      <header className="arena-board-header">
        <div>
          <div className="arena-kicker">
            <Trophy /> Winner board
          </div>
          <h2>Team leaders</h2>
        </div>
        <div className="arena-board-period">
          <strong>{period}</strong>
          <small>
            {monthToDate ? "Month to date" : "Selected period"}
          </small>
        </div>
      </header>
      <div className="arena-board-toolbar">
        <div className="arena-metric-switch" aria-label="Rank reps by">
          {metrics.map((m) => (
            <button
              key={m.key}
              aria-pressed={metric === m.key}
              onClick={() => setMetric(m.key)}
            >
              {m.label}
            </button>
          ))}
        </div>
        <span className="arena-leader-note" aria-live="polite">
          {hasWinner
            ? tied
              ? "Tied for the lead"
              : `${leader.row.rep.name.split(" ")[0]} leads`
            : ranked.some((r) => r.value !== null)
              ? "No leader yet"
              : "Waiting for live data"}
        </span>
      </div>
      <div
        className={`arena-podium ${ranked.length === 1 ? "arena-solo" : ""}`}
      >
        {ranked.slice(0, 3).map(card)}
      </div>
      {ranked.length > 3 && (
        <div className="arena-challengers">
          {ranked.slice(3).map(({ row, value, rank }) => (
            <button
              key={row.rep.slug}
              onClick={() => setSelected(row.rep.slug)}
            >
              <span className="arena-challenger-rank">
                {rank ? String(rank).padStart(2, "0") : "—"}
              </span>
              <span className="arena-mini-avatar" data-rep={row.rep.slug}>
                {initials(row.rep.name)}
              </span>
              <strong>{row.rep.name}</strong>
              <span>
                {value === null
                  ? "—"
                  : metric === "wonValue"
                    ? money(value)
                    : value.toLocaleString()}{" "}
                <small>{value === null ? "unavailable" : category.unit}</small>
              </span>
              <b>↗</b>
            </button>
          ))}
        </div>
      )}
      <div className="arena-achievements">
        <span className="arena-achievement-label">✦ MILESTONES</span>
        {achievements.length ? (
          achievements.map((a) => (
            <button
              key={a.rep.slug + a.label}
              onClick={() => setSelected(a.rep.slug)}
            >
              <span>✓</span> {a.rep.name.split(" ")[0]} · {a.label}
            </button>
          ))
        ) : (
          <p>No milestones completed yet.</p>
        )}
      </div>
      <dialog
        ref={dialog}
        className="arena-dialog"
        aria-label="Rep spotlight"
        onClose={() => setSelected(null)}
        onClick={(e) => {
          if (e.target === e.currentTarget) dialog.current?.close();
        }}
      >
        {focus && (
          <>
            <button
              className="arena-dialog-close"
              aria-label="Close rep spotlight"
              onClick={() => dialog.current?.close()}
            >
              ✕
            </button>
            <div className="arena-spotlight-head">
              <span className="arena-avatar" data-rep={focus.rep.slug}>
                {initials(focus.rep.name)}
              </span>
              <div>
                <span className="arena-kicker">REP SPOTLIGHT</span>
                <h2>{focus.rep.name}</h2>
                <p>
                  {focus.rep.role} ·{" "}
                  <a href={`tel:${focus.rep.phone}`}>{focus.rep.phone}</a>
                </p>
              </div>
            </div>
            <p className="arena-spotlight-period">
              Call goal: {period} · Monthly goals: {month}
            </p>
            <div className="arena-rings">
              <Ring
                label={
                  single
                    ? "Daily calls"
                    : `Calls · ${data.range.days.length} days`
                }
                value={
                  data.available.calls && focus.rep.userId
                    ? focus.current.dials
                    : null
                }
                target={REP_KPI_TARGETS.dailyCalls * data.range.days.length}
              />
              <Ring
                label="Weekly Discoveries"
                value={
                  data.available.appointments
                    ? (focus.current.weeklyBooked ?? null)
                    : null
                }
                target={REP_KPI_TARGETS.weeklyDiscoveries}
              />
              <Ring
                label="Monthly Discoveries"
                value={
                  data.available.appointments
                    ? (focus.current.monthlyBooked ?? null)
                    : null
                }
                target={REP_KPI_TARGETS.monthlyDiscoveries}
              />
              <Ring
                label="Monthly proposals"
                value={focus.current.monthlyProposals ?? null}
                target={REP_KPI_TARGETS.monthlyProposals}
              />
              <Ring
                label="Monthly wins"
                value={
                  data.available.opportunities && focus.rep.userId
                    ? (focus.current.monthlyWonCount ?? null)
                    : null
                }
                target={REP_KPI_TARGETS.monthlyWonDeals}
              />
            </div>
            <p className="arena-spotlight-period">
              Wins: {REP_KPI_TARGETS.monthlyWonDeals}–
              {REP_KPI_TARGETS.monthlyWonDealsStretch}/mo ·{" "}
              {money(REP_KPI_TARGETS.monthlyRevenueMin)} min ·{" "}
              {money(REP_KPI_TARGETS.monthlyRevenueTarget)} target ·{" "}
              {money(REP_KPI_TARGETS.minAnnualizedDeal)}+ annualized per deal.
              Proposals within {REP_KPI_TARGETS.proposalBusinessDays} business
              days of qualifying.
            </p>
            <div className="arena-spotlight-stats">
              <div>
                <span>Answered calls · selected period</span>
                <strong>
                  {data.available.calls && focus.rep.userId
                    ? focus.current.answers
                    : "—"}
                </strong>
              </div>
              <div>
                <span>Open pipeline · current snapshot</span>
                <strong>
                  {data.available.opportunities && focus.rep.userId
                    ? money(focus.current.openValue)
                    : "—"}
                </strong>
              </div>
              <div>
                <span>
                  {fullContract ? "Won full contract value" : "Won sales value"}{" "}
                  · selected period
                </span>
                <strong>
                  {data.available.opportunities && focus.rep.userId
                    ? money(focus.current.wonValue)
                    : "—"}
                </strong>
              </div>
            </div>
          </>
        )}
      </dialog>
    </section>
  );
}
