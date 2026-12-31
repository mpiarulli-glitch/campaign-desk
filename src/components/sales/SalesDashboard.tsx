"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  csvCell,
  sumDiscovery,
  TIME_ZONE,
  REP_KPI_TARGETS,
  SALES_AUTO_REFRESH_MS,
  type Metrics,
  type SalesData,
  type SalesRow,
  type Task,
} from "@/lib/sales/model";
import { shouldAutoRefresh } from "@/lib/sales/refresh";
import "./sales.css";
import { WinnerBoard } from "./WinnerBoard";
import { WinCelebration } from "./WinCelebration";
import { GoalProgress } from "./GoalProgress";
import { RepGoals } from "./RepGoals";
import { RepScorecard } from "./RepScorecard";
import { SalesConnection } from "./SalesConnection";
import { JarvisConsole } from "./JarvisConsole";
import { winCallout } from "@/lib/sales/jarvis-brief";
const money = (v: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(v);
const num = (v: number) => v.toLocaleString();
const rate = (a: number, b: number) =>
  b ? `${((a / b) * 100).toFixed(1)}%` : "—";
const date = (s: string) =>
  new Intl.DateTimeFormat("en-US", {
    timeZone: TIME_ZONE,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(s));
const tooltips: Record<string, string> = {
  "Outbound dials":
    "Outbound GHL call messages attributed by message user ID; sender phone is used only when user ID is absent. Includes all outbound sources.",
  "Answered calls":
    "Outbound calls with GHL call status answered, connected or completed. This indicates a connected call, not a verified human conversation.",
  "Discovery meetings":
    "Non-cancelled Discovery appointments scheduled in this period. Show rate = showed / (showed + noshow) for past meetings with a recorded outcome.",
  "Open pipeline":
    "Current open opportunity value in the approved sales pipelines for the selected roster owners. A live snapshot, independent of date range; historical deltas unavailable.",
  "Won opportunity value":
    "Current GHL opportunity monetary value, credited to the original sales owner. Later GHL corrections update the stored amount on the next sync. This is not recognized revenue or a calculated 12-month contract value.",
  "Won full contract value":
    "Won opportunity value multiplied by the GHL Contract Length field (months) on each deal. Deals with no Contract Length count at their opportunity value and are flagged. This is contract value, not recognized revenue.",
};
function Help({ label, text }: { label: string; text?: string }) {
  return (
    <span
      className="sales-help"
      tabIndex={0}
      aria-label={text || tooltips[label]}
    >
      ⓘ<span role="tooltip">{text || tooltips[label]}</span>
    </span>
  );
}
function Delta({ current, previous }: { current: number; previous: number }) {
  return (
    <span className={`sales-delta ${current < previous ? "down" : ""}`}>
      {previous
        ? `${current >= previous ? "+" : ""}${(((current - previous) / previous) * 100).toFixed(1)}%`
        : current
          ? `+${num(current)} from zero`
          : "No change"}{" "}
      <span>vs prior period</span>
    </span>
  );
}
function sum(rows: SalesRow[], key: "current" | "previous") {
  return rows.reduce(
    (a, r) => {
      for (const k of Object.keys(a) as (keyof Metrics)[])
        a[k] = (a[k] ?? 0) + (r[key][k] ?? 0);
      return a;
    },
    {
      dials: 0,
      answers: 0,
      booked: 0,
      shows: 0,
      elapsedMeetings: 0,
      openValue: 0,
      openCount: 0,
      wonValue: 0,
      wonContractValue: 0,
      wonMissingContract: 0,
      wonCount: 0,
      monthlyWon: 0,
      monthlyWonContractValue: 0,
      monthlyWonCount: 0,
      monthlyBooked: 0,
      weeklyBooked: 0,
      monthlyProposals: 0,
      agreementsSent: 0,
      agreementsSigned: 0,
      agreementSignRate: 0,
    } as Metrics,
  );
}
function Empty({ children }: { children: React.ReactNode }) {
  return <div className="sales-empty">{children}</div>;
}
export function SalesDashboard({ shareToken }: { shareToken?: string } = {}) {
  const apiBase = shareToken
    ? `/api/sales/shared/${encodeURIComponent(shareToken)}`
    : "/api/sales";
  const [range, setRange] = useState("This Month"),
    [from, setFrom] = useState(""),
    [to, setTo] = useState("");
  const [view, setView] = useState("team"),
    [rep, setRep] = useState("luis"),
    [pipeline, setPipeline] = useState("all"),
    [stage, setStage] = useState<string | null>(null);
  const [data, setData] = useState<SalesData | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState("");
  const [performanceView, setPerformanceView] = useState<"scorecard" | "goals">(
    "scorecard",
  );
  const [hoverBar, setHoverBar] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const [previewSignal, setPreviewSignal] = useState(0);
  const [fullContract, setFullContract] = useState(true);
  const [winCall, setWinCall] = useState<{ id: string; line: string } | null>(null);
  const [queue, setQueue] = useState<{
    tasks: Task[];
    syncedAt: string;
  } | null>(null);
  const [queueError, setQueueError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    setQueue(null);
    setQueueError("");
    const timeout = AbortSignal.timeout(32_000);
    const signal = AbortSignal.any([controller.signal, timeout]);
    fetch(`${apiBase}/tasks${retry && !shareToken ? "?refresh=1" : ""}`, {
      signal,
      cache: "no-store",
    })
      .then(async (r) => {
        const body = await r.json();
        if (!r.ok)
          throw new Error(body.error || "Follow-up tasks unavailable.");
        setQueue(body);
      })
      .catch((e) => {
        if (!controller.signal.aborted)
          setQueueError(
            e instanceof Error && e.name === "TimeoutError"
              ? "Follow-up tasks timed out."
              : e instanceof Error
                ? e.message
                : "Follow-up tasks unavailable.",
          );
      });
    return () => controller.abort();
  }, [retry, apiBase, shareToken]);
  const dataRef = useRef<SalesData | null>(null);
  const inFlightRef = useRef(false);
  const lastSyncedAtRef = useRef<number | null>(null);
  dataRef.current = data;
  const load = useCallback(
    async (
      signal: AbortSignal,
      options: { quiet?: boolean; force?: boolean } = {},
    ) => {
      if (range === "Custom" && (!from || !to)) {
        setLoading(false);
        setData(null);
        return;
      }
      if (inFlightRef.current && options.quiet) return;
      inFlightRef.current = true;
      const quiet = Boolean(options.quiet && dataRef.current);
      if (!quiet) {
        setLoading(true);
        setError("");
        if (!dataRef.current) setData(null);
      }
      try {
        const query = new URLSearchParams({
          range,
          from,
          to,
          ...(!shareToken && options.force ? { refresh: "1" } : {}),
        });
        const r = await fetch(`${apiBase}?${query}`, {
          signal,
          cache: "no-store",
        });
        const body = await r.json();
        if (!r.ok) throw new Error(body.error || "Unable to sync sales data.");
        setError("");
        setData(body);
        lastSyncedAtRef.current = Date.parse(body.syncedAt) || Date.now();
      } catch (e) {
        if (!signal.aborted)
          setError(
            e instanceof Error ? e.message : "Unable to sync sales data.",
          );
      } finally {
        inFlightRef.current = false;
        if (!signal.aborted && !quiet) setLoading(false);
      }
    },
    // reloadKey re-reads after a new win; the webhook already cleared the server cache.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [range, from, to, retry, reloadKey, apiBase, shareToken],
  );
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal, { force: retry > 0 && !shareToken });
    return () => controller.abort();
  }, [load, retry]);
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    const controller = new AbortController();
    const tick = (requireDue: boolean) => {
      if (
        !shouldAutoRefresh({
          hidden: document.hidden,
          inFlight: inFlightRef.current,
          lastSyncedAt: lastSyncedAtRef.current,
          requireDue,
        })
      )
        return;
      void load(controller.signal, { quiet: true });
      fetch(`${apiBase}/tasks`, {
        signal: controller.signal,
        cache: "no-store",
      })
        .then(async (r) => {
          const body = await r.json();
          if (!r.ok)
            throw new Error(body.error || "Follow-up tasks unavailable.");
          setQueue(body);
          setQueueError("");
        })
        .catch((e) => {
          if (!controller.signal.aborted)
            setQueueError(
              e instanceof Error ? e.message : "Follow-up tasks unavailable.",
            );
        });
    };
    const start = () => {
      if (timer) clearInterval(timer);
      timer = setInterval(() => tick(true), SALES_AUTO_REFRESH_MS);
    };
    const onVisibility = () => {
      if (document.hidden) {
        if (timer) clearInterval(timer);
        timer = undefined;
        return;
      }
      tick(true);
      start();
    };
    start();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      controller.abort();
      if (timer) clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [load, apiBase, shareToken]);
  // Full contract is the default: Value × Contract Length. Opportunity value
  // remains available as a toggle. Missing Contract Length falls back to 1 month.
  const asContract = (m: Metrics): Metrics => ({
    ...m,
    wonValue: m.wonContractValue,
    monthlyWon: m.monthlyWonContractValue,
  });
  const rows =
    data?.rows
      .filter((r) => view === "team" || r.rep.slug === rep)
      .map((r) =>
        fullContract
          ? {
              ...r,
              current: asContract(r.current),
              previous: asContract(r.previous),
            }
          : r,
      ) || [];
  const current = sum(rows, "current"),
    previous = sum(rows, "previous");
  const available = data?.available;
  const owners = rows.map((r) => r.rep.userId).filter(Boolean);
  const mapped = rows.every((r) => r.rep.userId);
  const discovery = sumDiscovery(rows.map((r) => r.current));
  const previousDiscovery = sumDiscovery(rows.map((r) => r.previous));
  const unmappedCalendars = rows
    .filter((r) => !r.rep.calendarId)
    .map((r) => r.rep.name.split(" ")[0]);
  const meetingsMapped = discovery.booked !== null;
  const deals =
    data?.deals.filter(
      (d) =>
        (view === "team" || owners.includes(d.assignedTo || "")) &&
        (pipeline === "all" || d.pipelineId === pipeline),
    ) || [];
  const pipelineStages =
    data?.pipelines
      .filter((p) => pipeline === "all" || p.id === pipeline)
      .flatMap((p) =>
        p.stages.map((s) => ({
          ...s,
          key: `${p.id}:${s.id}`,
          pipelineId: p.id,
          pipelineName: p.name,
        })),
      ) || [];
  const chart = data
    ? data.range.days.length === 1
      ? rows.map((r) => ({
          label: r.rep.name.split(" ")[0],
          dials: r.current.dials,
          answers: r.current.answers,
        }))
      : data.range.days.map((day) => {
          const values = data.daily.filter(
            (d) => d.day === day && rows.some((r) => r.rep.slug === d.rep),
          );
          return {
            label: day.slice(5),
            dials: values.reduce((s, d) => s + d.dials, 0),
            answers: values.reduce((s, d) => s + d.answers, 0),
          };
        })
    : [];
  function exportCsv() {
    const header = [
      "Rep",
      "Dials",
      "Answers",
      "Answer %",
      "Discovery booked",
      "Open pipeline USD",
      fullContract ? "Won full contract value USD" : "Won sales value USD",
      "Monthly sales quota USD",
      "Month to date won USD",
      "Monthly sales quota %",
      "Daily call target",
      "Days with 50 calls in selected period",
      "Weekly Discovery meetings",
      "Weekly Discovery target",
      "Monthly Discovery meetings",
      "Monthly Discovery target",
      "Monthly proposals sent",
      "Monthly proposal target",
      "Month to date won deals",
      "Monthly won deal target",
      "Monthly won deal stretch target",
      "Monthly annualized revenue min USD",
      "Monthly annualized revenue target USD",
      "Strategy/Proposal meetings scheduled in selected period",
      "Agreements sent",
      "Agreements signed",
      "Agreement sign rate percent",
      "Call to Discovery matched-contact progression percent",
      "Call to Discovery starting contacts",
      "Discovery to Strategy matched-contact progression percent",
      "Discovery to Strategy starting contacts",
      "Strategy to Win matched-contact progression percent",
      "Strategy to Win starting contacts",
    ];
    const cells = rows.map((r) => [
      r.rep.name,
      available?.calls && r.rep.userId ? r.current.dials : null,
      available?.calls && r.rep.userId ? r.current.answers : null,
      available?.calls && r.rep.userId
        ? rate(r.current.answers, r.current.dials)
        : null,
      available?.appointments ? r.current.booked : null,
      available?.opportunities && r.rep.userId ? r.current.openValue : null,
      available?.opportunities && r.rep.userId ? r.current.wonValue : null,
      r.rep.quota,
      available?.opportunities && r.rep.userId ? r.current.monthlyWon : null,
      available?.opportunities && r.rep.userId
        ? ((r.current.monthlyWon / r.rep.quota) * 100).toFixed(1)
        : null,
      REP_KPI_TARGETS.dailyCalls,
      available?.calls && r.rep.userId
        ? (data?.daily.filter(
            (d) => d.rep === r.rep.slug && d.dials >= REP_KPI_TARGETS.dailyCalls,
          ).length ?? 0)
        : null,
      available?.appointments ? r.current.weeklyBooked : null,
      REP_KPI_TARGETS.weeklyDiscoveries,
      available?.appointments ? r.current.monthlyBooked : null,
      REP_KPI_TARGETS.monthlyDiscoveries,
      r.current.monthlyProposals,
      REP_KPI_TARGETS.monthlyProposals,
      available?.opportunities && r.rep.userId
        ? r.current.monthlyWonCount
        : null,
      REP_KPI_TARGETS.monthlyWonDeals,
      REP_KPI_TARGETS.monthlyWonDealsStretch,
      REP_KPI_TARGETS.monthlyRevenueMin,
      REP_KPI_TARGETS.monthlyRevenueTarget,
      data?.funnel?.find((f) => f.slug === r.rep.slug)?.strategyMeetings ??
        null,
      r.current.agreementsSent,
      r.current.agreementsSigned,
      r.current.agreementSignRate,
      data?.funnel?.find((f) => f.slug === r.rep.slug)?.rates.callToDiscovery
        .percent ?? null,
      data?.funnel?.find((f) => f.slug === r.rep.slug)?.rates.callToDiscovery
        .from ?? null,
      data?.funnel?.find((f) => f.slug === r.rep.slug)?.rates
        .discoveryToStrategy.percent ?? null,
      data?.funnel?.find((f) => f.slug === r.rep.slug)?.rates
        .discoveryToStrategy.from ?? null,
      data?.funnel?.find((f) => f.slug === r.rep.slug)?.rates.strategyToWin
        .percent ?? null,
      data?.funnel?.find((f) => f.slug === r.rep.slug)?.rates.strategyToWin
        .from ?? null,
    ]);
    const url = URL.createObjectURL(
      new Blob(
        [
          "\uFEFF" +
            [header, ...cells]
              .map((row) => row.map(csvCell).join(","))
              .join("\r\n"),
        ],
        { type: "text/csv;charset=utf-8" },
      ),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = `meg-sales-${range.toLowerCase().replaceAll(" ", "-")}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }
  const observed = mapped && rows.length ? data?.observedCalls : undefined;
  const callValue = (key: "dials" | "answers") => {
    if (!observed) return num(current[key]);
    const count = rows.reduce((sum, row) => sum + observed.byRep[row.rep.slug][key], 0);
    if (observed.incomplete && !count) return "—";
    return (observed.incomplete ? "≥ " : "") + num(count);
  };
  const cards = [
    {
      label: "Outbound dials",
      value: callValue("dials"),
      detail: "Outbound calling activity",
      ok: (available?.calls || !!observed) && mapped,
      key: "dials" as const,
    },
    {
      label: "Answered calls",
      value: callValue("answers"),
      detail: observed ? "Answered outbound calls" : `${rate(current.answers, current.dials)} answer rate`,
      ok: (available?.calls || !!observed) && mapped,
      key: "answers" as const,
    },
    {
      label: "Discovery meetings",
      value: discovery.booked === null ? "—" : num(discovery.booked),
      detail: `${rate(discovery.shows || 0, discovery.elapsedMeetings || 0)} show rate${
        unmappedCalendars.length
          ? ` · ${unmappedCalendars.join(", ")} calendar not linked`
          : ""
      }`,
      ok: Boolean(available?.appointments && meetingsMapped),
      key: "booked" as const,
    },
    {
      label: "Open pipeline",
      value: money(current.openValue),
      detail: `${num(current.openCount)} open deals · current snapshot`,
      ok: available?.opportunities && mapped,
      key: "openValue" as const,
    },
    {
      label: fullContract ? "Won full contract value" : "Won opportunity value",
      value: money(current.wonValue),
      detail:
        `${num(current.wonCount)} won deals` +
        (fullContract && current.wonMissingContract
          ? ` · ${num(current.wonMissingContract)} missing Contract Length`
          : ""),
      ok: available?.opportunities && mapped,
      key: "wonValue" as const,
    },
  ];
  return (
    <main className="sales-dashboard">
      <WinCelebration
        apiBase={apiBase}
        rows={data?.rows || []}
        onWin={() => setReloadKey((n) => n + 1)}
        previewSignal={previewSignal}
        fullContract={fullContract}
        onCelebrate={(win) =>
          setWinCall({
            id: win.key,
            line: winCallout({
              name: win.name,
              value: win.value,
              months: win.months,
              fullContract,
              preview: win.preview,
            }),
          })
        }
      />
      <header className="sales-heading">
        <div>
          <div className="sales-eyebrow">
            <span /> MARKETING EMPIRE GROUP
          </div>
          <h1>Road To $10M</h1>
          <p>
            One team. Bigger ambitions. Every conversation moves us forward.
          </p>
        </div>
        <div className="sales-heading-actions">
          <div
            className="sales-contract-toggle"
            role="group"
            aria-label="Won value basis"
          >
            <button
              type="button"
              aria-pressed={!fullContract}
              onClick={() => setFullContract(false)}
            >
              Opportunity value
            </button>
            <button
              type="button"
              aria-pressed={fullContract}
              onClick={() => setFullContract(true)}
              title="Opportunity value × the GHL Contract Length field (months)"
            >
              Full contract
            </button>
          </div>
          {!shareToken && (
            <details className="sales-connection-settings">
              <summary aria-label="Sales settings" title="Sales settings">
                ⚙
              </summary>
              <div className="sales-connection-popover">
                <button
                  type="button"
                  className="sales-celebrate-preview"
                  onClick={(event) => {
                    setPreviewSignal((n) => n + 1);
                    event.currentTarget.closest("details")?.removeAttribute("open");
                  }}
                >
                  Preview win celebration
                </button>
                {data?.warnings.length ? (
                  <details className="sales-notices">
                    <summary>
                      Data coverage · {data.warnings.length} notes
                    </summary>
                    <ul>
                      {data.warnings.map((w) => (
                        <li key={w}>{w}</li>
                      ))}
                    </ul>
                  </details>
                ) : null}
                <SalesConnection onConnected={() => setRetry((n) => n + 1)} />
              </div>
            </details>
          )}
        </div>
      </header>
      <div data-jarvis-panel="pace">
        <GoalProgress
          ytd={data?.yearToDate}
          fullContract={fullContract}
          loading={loading}
          periodWon={
            data && available?.opportunities && mapped ? current.wonValue : null
          }
          openPipeline={
            data && available?.opportunities && mapped ? current.openValue : null
          }
        />
      </div>
      <section className="sales-controls" aria-label="Dashboard filters">
        <div className="sales-filter">
          <label htmlFor="sales-range">Reporting period</label>
          <select
            id="sales-range"
            value={range}
            onChange={(e) => setRange(e.target.value)}
          >
            {[
              "Today",
              "Yesterday",
              "This Week",
              "This Month",
              "Last 30 Days",
              "Custom",
            ].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </div>
        {range === "Custom" && (
          <div className="sales-custom">
            <label>
              From
              <input
                type="date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
              />
            </label>
            <label>
              Through
              <input
                type="date"
                value={to}
                onChange={(e) => setTo(e.target.value)}
              />
            </label>
          </div>
        )}
        <label className="sales-filter">
          Sales rep
          <select
            value={view === "team" ? "all" : rep}
            onChange={(e) => {
              if (e.target.value === "all") setView("team");
              else {
                setView("individual");
                setRep(e.target.value);
              }
            }}
          >
            <option value="all">All</option>
            {(data?.rows || []).map((r) => (
              <option value={r.rep.slug} key={r.rep.slug}>
                {r.rep.name}
              </option>
            ))}
          </select>
        </label>
        <div className="sales-sync">
          <span
            aria-live="polite"
            title="Auto-syncs every 5m from GoHighLevel while this tab is open."
          >
            {loading
              ? "Syncing live sources…"
              : data
                ? `${data.errors.length || data.staleCallsAt ? "Last sync attempt" : "Last synced"} ${date(data.syncedAt)} PT · Auto-syncs every 5m`
                : "Not synced"}
          </span>
          <button disabled={loading} onClick={() => setRetry((n) => n + 1)}>
            ↻ Refresh
          </button>
        </div>
      </section>
      {error && (
        <div className="sales-error" role="alert">
          {error}{" "}
          <button onClick={() => setRetry((n) => n + 1)}>Try again</button>
        </div>
      )}
      {!!data?.delayedSources?.length && !data.rateLimited && <div className="sales-error" role="status">
        Delayed · {data.delayedSources.join(", ")}. Showing the last successful sync from {date(data.syncedAt)} PT. Retrying automatically.
      </div>}
      {data?.staleCallsAt && (
        <div className="sales-error" role="status">
          <strong>Call data delayed.</strong> Showing verified calls through {date(data.staleCallsAt)} PT.
          The next sync will retry automatically.
        </div>
      )}
      {observed && (
        <div className="sales-error" role="status">
          {observed.incomplete
            ? "GHL returned an incomplete call history. ≥ shows the minimum confirmed count. A dash means no calls could be confirmed."
            : "Call counts for this period are complete. GHL returned incomplete data outside this period."}
          {" "}Call comparisons and detailed reporting will resume after a complete sync.
        </div>
      )}
      {data?.rateLimited && (
        <div className="sales-error" role="status">
          GHL is limiting requests. Showing the dashboard from {date(data.syncedAt)} PT until the next successful sync.
        </div>
      )}
      {data?.errors
        .filter(e => !observed || e.source !== "calls")
        .filter(
          (e, i, all) => all.findIndex((x) => x.message === e.message) === i,
        )
        .map((e) => (
          <div className="sales-error" role="alert" key={e.source}>
            <strong>
              {data.errors
                .filter((x) => x.message === e.message)
                .map((x) => x.source)
                .join(", ")}{" "}
              unavailable.
            </strong>{" "}
            {e.message}
          </div>
        ))}
      {loading && !data ? (
        <div
          className="sales-skeleton"
          aria-label="Loading sales dashboard"
          aria-busy="true"
        >
          <div className="sales-kpis">
            {Array.from({ length: 5 }, (_, i) => (
              <div key={i} />
            ))}
          </div>
          <div />
          <div />
        </div>
      ) : !data ? (
        <Empty>
          {range === "Custom" && (!from || !to)
            ? "Choose a start and end date to load live results."
            : "Connect GHL and refresh to view live sales performance."}
        </Empty>
      ) : (
        <>
          <section
            className="sales-kpis"
            aria-label="Key performance indicators"
          >
            {cards.map((c) => (
              <article
                className="sales-card"
                key={c.label}
                data-jarvis-panel={
                  c.key === "wonValue"
                    ? "won"
                    : c.key === "openValue"
                      ? "pipeline"
                      : c.key === "booked"
                        ? "discovery"
                        : "dials"
                }
              >
                <div className="sales-card-label">
                  {c.label}
                  <Help label={c.label} />
                </div>
                <strong>{c.ok ? c.value : "—"}</strong>
                <p>{c.ok ? c.detail : "Data unavailable"}</p>
                {observed && (c.key === "dials" || c.key === "answers") ? (
                  <span className="sales-muted">{observed.incomplete ? "Partial data" : "Comparison unavailable"}</span>
                ) : c.ok && c.key !== "openValue" ? (
                  <Delta
                    current={
                      c.key === "booked"
                        ? discovery.booked || 0
                        : current[c.key] || 0
                    }
                    previous={
                      c.key === "booked"
                        ? previousDiscovery.booked || 0
                        : previous[c.key] || 0
                    }
                  />
                ) : (
                  <span className="sales-muted">
                    {c.key === "openValue"
                      ? "Historical snapshot unavailable"
                      : "Check data coverage"}
                  </span>
                )}
              </article>
            ))}
          </section>
          <div data-jarvis-panel="reps">
            <WinnerBoard data={data} rows={rows} fullContract={fullContract} />
          </div>
          <div className="sales-performance-toolbar">
            <div
              className="arena-metric-switch"
              aria-label="Rep scorecard view"
            >
              <button
                aria-pressed={performanceView === "scorecard"}
                onClick={() => setPerformanceView("scorecard")}
              >
                Scorecard
              </button>
              <button
                aria-pressed={performanceView === "goals"}
                onClick={() => setPerformanceView("goals")}
              >
                Goals
              </button>
            </div>
          </div>
          {performanceView === "scorecard" ? (
            <RepScorecard data={data} rows={rows} fullContract={fullContract} />
          ) : (
            <RepGoals data={data} rows={rows} />
          )}
          <details className="sales-full-scorecard">
            <summary>
              Explore the full team scorecard{" "}
              <span>All metrics · CSV export ↗</span>
            </summary>
            <section className="sales-panel">
              <div className="sales-section-head">
                <div>
                  <h2>Rep leaderboard</h2>
                  <p>
                    Ranked by won sales value · quota uses the current Pacific
                    month
                  </p>
                </div>
                <button onClick={exportCsv}>↓ Export CSV</button>
              </div>
              <div className="sales-table-wrap">
                <table>
                  <thead>
                    <tr>
                      {[
                        "Rank / Sales rep",
                        "Dials",
                        "Answers",
                        "Answer %",
                        "Booked",
                        "Agreements sent",
                        "Sign rate",
                        "Open pipeline",
                        fullContract ? "Won full contract" : "Won sales value",
                        "Monthly sales quota",
                      ].map((h, i) => (
                        <th key={h}>
                          {h}{" "}
                          {i > 0 && (
                            <Help
                              label={h}
                              text={
                                i < 4
                                  ? tooltips[
                                      i === 1
                                        ? "Outbound dials"
                                        : "Answered calls"
                                    ]
                                  : i === 4
                                    ? tooltips["Discovery meetings"]
                                    : i === 5 || i === 6
                                      ? "Agreements sent in the selected period and the share later signed. Uses GHL Documents when scoped, otherwise mapped pipeline stages."
                                      : i === 7
                                        ? tooltips["Open pipeline"]
                                        : i === 8
                                          ? tooltips["Won opportunity value"]
                                          : "Current Pacific month won revenue divided by configured monthly quota. Independent of reporting range."
                              }
                            />
                          )}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {[...rows]
                      .sort(
                        (a, b) =>
                          b.current.wonValue - a.current.wonValue ||
                          a.rep.name.localeCompare(b.rep.name),
                      )
                      .map((r, i) => {
                        const m = r.current,
                          callsOk = available?.calls && r.rep.userId,
                          dealsOk = available?.opportunities && r.rep.userId;
                        return (
                          <tr key={r.rep.slug}>
                            <td>
                              <div className="sales-person">
                                <span className="sales-rank">
                                  {dealsOk
                                    ? String(i + 1).padStart(2, "0")
                                    : "—"}
                                </span>
                                <span className="sales-avatar">
                                  {r.rep.name
                                    .split(" ")
                                    .map((n) => n[0])
                                    .join("")}
                                </span>
                                <div>
                                  <strong>{r.rep.name}</strong>
                                  <small>
                                    {r.rep.role} ·{" "}
                                    <a href={`tel:${r.rep.phone}`}>
                                      {r.rep.phone}
                                    </a>
                                  </small>
                                </div>
                              </div>
                            </td>
                            <td>{callsOk ? num(m.dials) : "—"}</td>
                            <td>{callsOk ? num(m.answers) : "—"}</td>
                            <td>{callsOk ? rate(m.answers, m.dials) : "—"}</td>
                            <td>
                              {available?.appointments
                                ? (m.booked ?? "—")
                                : "—"}
                            </td>
                            <td>
                              {m.agreementsSent === null
                                ? "—"
                                : num(m.agreementsSent)}
                            </td>
                            <td>
                              {m.agreementSignRate === null
                                ? "—"
                                : `${m.agreementSignRate.toFixed(1)}%`}
                            </td>
                            <td>{dealsOk ? money(m.openValue) : "—"}</td>
                            <td className="sales-won">
                              {dealsOk ? money(m.wonValue) : "—"}
                            </td>
                            <td>
                              <div className="sales-quota-label">
                                <span>
                                  {dealsOk
                                    ? `${((m.monthlyWon / r.rep.quota) * 100).toFixed(0)}%`
                                    : "—"}
                                </span>
                                <small>{money(r.rep.quota)}</small>
                              </div>
                              <progress
                                aria-label={`${r.rep.name} monthly quota`}
                                max={r.rep.quota}
                                value={dealsOk ? m.monthlyWon : 0}
                              />
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            </section>
          </details>
          <div className="sales-grid">
            <section className="sales-panel">
              <div className="sales-section-head">
                <div>
                  <h2>
                    Calling activity <Help label="Outbound dials" />
                  </h2>
                  <p>
                    {data.range.days.length === 1
                      ? "By rep"
                      : "By day · selected reps combined"}
                  </p>
                </div>
                <div className="sales-legend">
                  <span /> Dials <span /> Answered
                </div>
              </div>
              {!available?.calls || !mapped ? (
                <Empty>
                  Calling data unavailable. Check source access and rep mapping.
                </Empty>
              ) : chart.every((c) => !c.dials) ? (
                <Empty>No outbound calling activity in this period.</Empty>
              ) : (
                <div
                  className="sales-chart"
                  role="img"
                  aria-label="Outbound dials and answered calls"
                >
                  <div className="sales-chart-grid" aria-hidden="true">
                    <span />
                    <span />
                    <span />
                  </div>
                  <div className="sales-bars">
                    {chart.map((c, i) => {
                      const showLabel =
                        chart.length <= 10 ||
                        i === 0 ||
                        i === chart.length - 1 ||
                        i % Math.ceil(chart.length / 8) === 0;
                      return (
                        <div
                          className="sales-bar-group"
                          key={c.label}
                          onMouseEnter={() => setHoverBar(c.label)}
                          onMouseLeave={() => setHoverBar(null)}
                        >
                          {hoverBar === c.label ? (
                            <div className="sales-bar-tooltip">
                              {c.label}: {num(c.dials)} dials · {num(c.answers)}{" "}
                              answered
                            </div>
                          ) : null}
                          <div className="sales-bar-pair">
                            <div
                              style={{
                                height: `${(c.dials / Math.max(1, ...chart.map((x) => x.dials))) * 132}px`,
                              }}
                            />
                            <div
                              style={{
                                height: `${(c.answers / Math.max(1, ...chart.map((x) => x.dials))) * 132}px`,
                              }}
                            />
                          </div>
                          <small>{showLabel ? c.label : ""}</small>
                          <span className="sales-sr">
                            {c.dials} dials, {c.answers} answers
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </section>
            <section className="sales-panel">
              <div className="sales-section-head">
                <div>
                  <h2>
                    Pipeline breakdown <Help label="Open pipeline" />
                  </h2>
                  <p>Approved sales pipelines · select a stage to inspect</p>
                </div>
                <select
                  aria-label="Pipeline"
                  value={pipeline}
                  onChange={(e) => {
                    setPipeline(e.target.value);
                    setStage(null);
                  }}
                >
                  <option value="all">All sales pipelines</option>
                  {data.pipelines.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              {!available?.opportunities ? (
                <Empty>Pipeline data unavailable.</Empty>
              ) : !deals.length ? (
                <Empty>No open deals for this selection.</Empty>
              ) : (
                <div className="sales-stages">
                  {pipelineStages
                    .filter((s) =>
                      deals.some(
                        (d) =>
                          d.pipelineStageId === s.id &&
                          d.pipelineId === s.pipelineId,
                      ),
                    )
                    .map((s) => {
                      const ds = deals.filter(
                        (d) =>
                          d.pipelineStageId === s.id &&
                          d.pipelineId === s.pipelineId,
                      );
                      const value = ds.reduce(
                        (n, d) => n + Number(d.monetaryValue || 0),
                        0,
                      );
                      return (
                        <button
                          aria-pressed={stage === s.key}
                          onClick={() =>
                            setStage(stage === s.key ? null : s.key)
                          }
                          key={s.key}
                        >
                          <div>
                            <strong>{s.name}</strong>
                            <small>
                              {pipeline === "all" ? s.pipelineName : ""}
                            </small>
                          </div>
                          <span>
                            {ds.length} {ds.length === 1 ? "deal" : "deals"}
                          </span>
                          <b>{money(value)}</b>
                          <div className="sales-stage-track">
                            <i
                              style={{
                                width: `${(ds.length / deals.length) * 100}%`,
                              }}
                            />
                          </div>
                        </button>
                      );
                    })}
                </div>
              )}
              {stage && (
                <div className="sales-deals">
                  <h3>Open deals</h3>
                  {deals
                    .filter(
                      (d) => `${d.pipelineId}:${d.pipelineStageId}` === stage,
                    )
                    .map((d) => (
                      <a
                        key={d.id}
                        target="_blank"
                        rel="noreferrer"
                        href={`https://app.gohighlevel.com/v2/location/0GKlxMiOTyF1FJ3vPBfo/contacts/detail/${encodeURIComponent(d.contactId)}`}
                      >
                        <span>{d.name}</span>
                        <strong>
                          {money(Number(d.monetaryValue || 0))} ↗
                        </strong>
                      </a>
                    ))}
                </div>
              )}
            </section>
          </div>
          <div className="sales-grid">
            <section className="sales-panel">
              <div className="sales-section-head">
                <div>
                  <h2>Discovery meetings</h2>
                  <p>Confirmed · today through the next 3 Pacific days</p>
                </div>
                <Help label="Discovery meetings" />
              </div>
              {!available?.appointments ? (
                <Empty>Appointments unavailable.</Empty>
              ) : !data.appointments.some((a) =>
                  rows.some((r) => r.rep.calendarId === a.calendarId),
                ) ? (
                <Empty>No upcoming confirmed Discovery meetings.</Empty>
              ) : (
                <div className="sales-queue">
                  {data.appointments
                    .filter((a) =>
                      rows.some((r) => r.rep.calendarId === a.calendarId),
                    )
                    .sort((a, b) => a.startTime.localeCompare(b.startTime))
                    .map((a) => (
                      <div key={a.id}>
                        <span className="sales-queue-icon">◷</span>
                        <div>
                          <strong>{a.title}</strong>
                          <small>
                            {
                              rows.find(
                                (r) => r.rep.calendarId === a.calendarId,
                              )?.rep.name
                            }{" "}
                            · {date(a.startTime)} PT
                          </small>
                        </div>
                        <span className="sales-badge">Confirmed</span>
                      </div>
                    ))}
                </div>
              )}
            </section>
            <section className="sales-panel">
              <div className="sales-section-head">
                <div>
                  <h2>Action queue</h2>
                  <p>
                    Incomplete tasks · overdue first
                    {queue ? ` · synced ${date(queue.syncedAt)} PT` : ""}
                  </p>
                </div>
                <Help
                  label="Tasks"
                  text="All incomplete GHL contact tasks assigned to the selected reps. Overdue means the due date is before the current instant. Tasks are independent of reporting range."
                />
              </div>
              {queueError ? (
                <Empty>
                  {queueError}{" "}
                  <button type="button" onClick={() => setRetry((n) => n + 1)}>
                    Retry
                  </button>
                </Empty>
              ) : !queue ? (
                <Empty>Loading follow-ups…</Empty>
              ) : !queue.tasks.some((t) =>
                  owners.includes(t.assignedTo || ""),
                ) ? (
                <Empty>You’re all caught up. No pending follow-up tasks.</Empty>
              ) : (
                <div className="sales-queue">
                  {queue.tasks
                    .filter((t) => owners.includes(t.assignedTo || ""))
                    .sort(
                      (a, b) =>
                        (Date.parse(a.dueDate) || Infinity) -
                        (Date.parse(b.dueDate) || Infinity),
                    )
                    .map((t) => (
                      <a
                        key={`${t.contactId}:${t.id}`}
                        target="_blank"
                        rel="noreferrer"
                        href={`https://app.gohighlevel.com/v2/location/0GKlxMiOTyF1FJ3vPBfo/contacts/detail/${encodeURIComponent(t.contactId)}`}
                      >
                        <span className="sales-queue-icon">✓</span>
                        <div>
                          <strong>{t.title}</strong>
                          <small>
                            {
                              rows.find((r) => r.rep.userId === t.assignedTo)
                                ?.rep.name
                            }{" "}
                            ·{" "}
                            {t.dueDate
                              ? date(t.dueDate) + " PT"
                              : "No due date"}
                          </small>
                        </div>
                        <span
                          className={`sales-badge ${Date.parse(t.dueDate) < Date.now() ? "overdue" : ""}`}
                        >
                          {Date.parse(t.dueDate) < Date.now()
                            ? "Overdue"
                            : "Pending"}{" "}
                          ↗
                        </span>
                      </a>
                    ))}
                </div>
              )}
            </section>
          </div>
          <footer className="sales-footer">
            MEG Sales Intelligence{" "}
            <span>
              Source: GoHighLevel · Values in USD · America/Los_Angeles
            </span>
          </footer>
        </>
      )}
      <JarvisConsole
        shareToken={shareToken}
        callout={winCall}
        snapshot={
          data
            ? {
                rangeLabel: range,
                viewLabel:
                  view === "team"
                    ? "the full team"
                    : rows[0]?.rep.name || "this rep",
                fullContract,
                current,
                previous,
                rows,
                yearToDate: data.yearToDate,
                callsReady: Boolean((available?.calls || observed) && mapped),
                dealsReady: Boolean(available?.opportunities && mapped),
                meetingsReady: Boolean(available?.appointments && meetingsMapped),
              }
            : null
        }
      />
    </main>
  );
}
