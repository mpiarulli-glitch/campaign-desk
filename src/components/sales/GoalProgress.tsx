"use client";
import {
  COMPANY_ANNUAL_REVENUE_TARGET,
  COMPANY_MONTHLY_REVENUE_TARGET,
  pacificDay,
  type YearToDate,
} from "@/lib/sales/model";

const money = (v: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    notation: v >= 1_000_000 ? "compact" : "standard",
    maximumFractionDigits: v >= 1_000_000 ? 2 : 0,
  }).format(v);
const compactMoney = (v: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(v);

// Share of the calendar year (Pacific) that has passed, for the pace marker.
export function yearPace(ytd: Pick<YearToDate, "start" | "end">, now = new Date()) {
  const start = Date.parse(ytd.start),
    end = Date.parse(ytd.end);
  return Math.min(1, Math.max(0, (now.getTime() - start) / (end - start)));
}

export function GoalProgress({
  ytd,
  fullContract,
  loading,
  periodWon,
  openPipeline,
}: {
  ytd: YearToDate | null | undefined;
  fullContract: boolean;
  loading: boolean;
  periodWon?: number | null;
  openPipeline?: number | null;
}) {
  const target = COMPANY_ANNUAL_REVENUE_TARGET;
  if (!ytd)
    return (
      <section className="goal-progress" aria-label="Progress to $10M">
        <div className="goal-progress-top">
          <span className="goal-progress-label">Progress to $10M</span>
          <strong>{loading ? "Loading…" : "Unavailable"}</strong>
        </div>
        <div className="goal-track" />
      </section>
    );
  const value = fullContract ? ytd.wonContractValue : ytd.wonValue;
  const share = Math.min(1, value / target);
  const pace = yearPace(ytd);
  const currentMonth = Number(pacificDay(new Date()).slice(5, 7));
  const monthlyTarget = COMPANY_MONTHLY_REVENUE_TARGET;
  return (
    <section className="goal-progress" aria-label={`Progress to $10M in ${ytd.year}`}>
      <div className="goal-progress-top">
        <span className="goal-progress-label">
          {ytd.year} progress to $10M ·{" "}
          {fullContract ? "full contract value" : "won opportunity value"}
        </span>
        <strong>
          {money(value)} <span>of {money(target)}</span>
        </strong>
      </div>
      <div
        className="goal-track"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={target}
        aria-valuenow={Math.round(value)}
        aria-valuetext={`${money(value)} of ${money(target)}, ${(share * 100).toFixed(1)} percent`}
      >
        <div className="goal-fill" style={{ width: `${Math.max(share * 100, value ? 1.2 : 0)}%` }} />
        <div
          className="goal-pace"
          style={{ left: `${pace * 100}%` }}
          title={`Calendar pace marker: ${Math.round(pace * 100)}% of the year elapsed`}
        />
      </div>
      <div className="goal-progress-stats">
        <div>
          <span>YTD won</span>
          <strong>{money(value)}</strong>
        </div>
        <div>
          <span>This period won</span>
          <strong>{periodWon == null ? "—" : money(periodWon)}</strong>
        </div>
        <div>
          <span>Open pipeline</span>
          <strong>{openPipeline == null ? "—" : money(openPipeline)}</strong>
        </div>
        <div>
          <span>Remaining to $10M</span>
          <strong>{money(Math.max(0, target - value))}</strong>
        </div>
      </div>
      <div className="goal-progress-foot">
        <span>
          {(share * 100).toFixed(1)}% there · {ytd.wonCount.toLocaleString()} won
          deals since Jan 1
        </span>
      </div>
      {fullContract && ytd.missingContract > 0 && (
        <p className="goal-note">
          {ytd.missingContract} won deals have no Contract Length yet and count
          at opportunity value.
        </p>
      )}
      <div className="goal-months" aria-label={`Monthly progress for ${ytd.year}`}>
        <div className="goal-months-head">
          <span>Monthly Progress</span>
          <small>
            Even pace {compactMoney(monthlyTarget)}/mo toward $10M ·{" "}
            {fullContract ? "full contract value" : "won opportunity value"}
          </small>
        </div>
        <div className="goal-months-grid">
          {(ytd.months || []).map((month) => {
            const actual = fullContract ? month.wonContractValue : month.wonValue;
            const filled = monthlyTarget
              ? Math.min(100, (actual / monthlyTarget) * 100)
              : 0;
            const current = month.month === currentMonth;
            return (
              <article
                key={month.month}
                className={`goal-month ${current ? "is-current" : ""}`}
              >
                <div className="goal-month-top">
                  <strong>{month.label}</strong>
                  <span>{filled.toFixed(0)}%</span>
                </div>
                <div
                  className="goal-month-track"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={Math.round(monthlyTarget)}
                  aria-valuenow={Math.round(actual)}
                  aria-label={`${month.label}: ${money(actual)} of ${compactMoney(monthlyTarget)}`}
                >
                  <div
                    className="goal-month-fill"
                    style={{ width: `${actual ? Math.max(filled, 2) : 0}%` }}
                  />
                </div>
                <p>
                  <b>{compactMoney(actual)}</b>
                  <span>of {compactMoney(monthlyTarget)}</span>
                </p>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
