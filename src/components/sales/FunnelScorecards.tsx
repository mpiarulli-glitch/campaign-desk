"use client";
import { funnelCoaching, type FunnelRate } from "@/lib/sales/funnel";
import { TIME_ZONE, type SalesData, type SalesRow } from "@/lib/sales/model";
const count = (value: number | null | undefined) =>
  value === null || value === undefined ? "—" : value.toLocaleString();
function Rate({
  label,
  rate,
}: {
  label: string;
  rate: FunnelRate | undefined;
}) {
  return (
    <div
      className="sales-funnel-rate"
      title={
        rate?.reason ||
        "Distinct contacts progressing in chronological order within the selected reporting period. Meetings use past scheduled times; cancellations and future meetings are excluded from rates."
      }
    >
      <span>
        {label} <span aria-hidden="true">ⓘ</span>
      </span>
      <strong>
        {rate?.percent === null || rate?.percent === undefined
          ? "—"
          : `${rate.percent.toFixed(1)}%`}
      </strong>
      <small>
        {rate?.percent !== null && rate?.percent !== undefined
          ? `${count(rate.progressed)} of ${count(rate.from)} contacts`
          : rate?.reason || "Funnel data unavailable."}
      </small>
    </div>
  );
}
export function FunnelScorecards({
  data,
  rows,
}: {
  data: SalesData;
  rows: SalesRow[];
}) {
  const month = new Intl.DateTimeFormat("en-US", {
    timeZone: TIME_ZONE,
    month: "long",
  }).format(new Date(data.range.monthStart));
  const period =
    data.range.days.length === 1
      ? data.range.days[0]
      : `${data.range.days[0]} — ${data.range.days.at(-1)}`;
  return (
    <section
      className="sales-funnel-section"
      aria-label="Rep funnel scorecards"
    >
      <div className="sales-funnel-intro">
        <p>Calls → Discovery → Strategy / Proposal → Closed-won</p>
        <span>{period} · Pacific Time</span>
      </div>
      <div className="sales-funnel-grid">
        {rows.map((row) => {
          const { rep, current } = row,
            funnel = data.funnel?.find((f) => f.slug === rep.slug);
          const dials =
            data.available.calls && rep.userId ? current.dials : null;
          const discovery = data.available.appointments ? current.booked : null;
          const wins = funnel?.wins ?? null;
          const values = [
            {
              label: "Calls",
              value: dials,
              unit: "outbound dials",
              tip: "Outbound call attempts in the selected period.",
            },
            {
              label: "Discovery",
              value: discovery,
              unit: "scheduled meetings",
              tip: "Non-cancelled Discovery meetings scheduled within the selected period, including future bookings.",
            },
            {
              label: "Strategy / Proposal",
              value: funnel?.strategyMeetings ?? null,
              unit: "scheduled meetings",
              tip: "Non-cancelled meetings on verified Strategy calendars within the selected period. This is the proposal meeting where scope is reviewed; Agreement Sent is not used as a substitute.",
            },
            {
              label: "Closed-won",
              value: wins,
              unit: "original-owner wins",
              tip: "Wins in the selected period retained for the original sales owner. Unavailable if undated historical wins prevent accurate period attribution.",
            },
          ];
          const cues = funnelCoaching({
            dials,
            monthlyDiscovery: data.available.appointments
              ? current.monthlyBooked
              : null,
            monthlyWins:
              data.available.opportunities &&
              rep.userId &&
              funnel?.wins !== null &&
              funnel?.wins !== undefined
                ? current.monthlyWonCount
                : null,
            days: data.range.days.length,
          });
          return (
            <article className="sales-funnel-card" key={rep.slug}>
              <header>
                <div>
                  <span className="arena-mini-avatar" data-rep={rep.slug}>
                    {rep.name
                      .split(" ")
                      .map((n) => n[0])
                      .join("")}
                  </span>
                  <div>
                    <h3>{rep.name}</h3>
                    <p>{rep.role}</p>
                  </div>
                </div>
                <span className="sales-funnel-period-label">
                  PERIOD ACTIVITY
                </span>
              </header>
              <ol className="sales-funnel-steps">
                {values.map((v, i) => (
                  <li key={v.label} title={v.tip}>
                    <span className="sales-funnel-step-number">0{i + 1}</span>
                    <strong>{count(v.value)}</strong>
                    <span className="sales-funnel-step-label">{v.label}</span>
                    <small>{v.unit}</small>
                    {i < 3 && <i aria-hidden="true">→</i>}
                  </li>
                ))}
              </ol>
              <p className="sales-funnel-rate-heading">
                Same-period contact progression · past scheduled meetings
              </p>
              <div className="sales-funnel-rates">
                <Rate
                  label="Call → Discovery"
                  rate={funnel?.rates.callToDiscovery}
                />
                <Rate
                  label="Discovery → Strategy"
                  rate={funnel?.rates.discoveryToStrategy}
                />
                <Rate
                  label="Strategy → Win"
                  rate={funnel?.rates.strategyToWin}
                />
              </div>
              <details className="sales-funnel-method">
                <summary>How these rates work</summary>
                <p>
                  These are same-period, contact-matched progression rates—not
                  the next total divided by the previous total. Repeat calls
                  count once per contact. Meetings must have a scheduled time
                  before now, follow the prior step, and fall in this reporting
                  period. Wins must follow the Strategy meeting and keep their
                  original sales owner. Longer periods give contacts more time
                  to progress.
                </p>
                <p>
                  Activity tiles include future meetings scheduled within the
                  period; conversion rates exclude them. A missing contact link,
                  calendar, or historical win date makes the affected rate
                  unavailable.
                </p>
              </details>
              {funnel?.coverage.length ? (
                <details className="sales-funnel-coverage">
                  <summary>
                    Data coverage · {funnel.coverage.length}{" "}
                    {funnel.coverage.length === 1 ? "note" : "notes"}
                  </summary>
                  <ul>
                    {funnel.coverage.map((note) => (
                      <li key={note}>{note}</li>
                    ))}
                  </ul>
                </details>
              ) : null}
              <div className="sales-funnel-coaching">
                <div>
                  <span aria-hidden="true">✦</span>
                  <strong>Coaching cues</strong>
                  <small>Calls: selected period · monthly goals: {month}</small>
                </div>
                <ul>
                  {cues.map((cue) => (
                    <li key={cue}>{cue}</li>
                  ))}
                </ul>
              </div>
            </article>
          );
        })}
      </div>
      <p className="arena-footnote">Progression is measured within the selected period. Use a longer reporting window to allow time between meetings and wins.</p>
    </section>
  );
}
