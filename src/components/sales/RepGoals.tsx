import {
  type SalesData,
  type SalesRow,
  TIME_ZONE,
  ROSTER,
  REP_KPI_TARGETS,
  COMPANY_ANNUAL_REVENUE_TARGET,
  elapsedBusinessDays,
} from "@/lib/sales/model";
const {
  dailyCalls: DAILY_CALLS,
  weeklyDiscoveries: WEEKLY_DISCOVERIES,
  monthlyDiscoveries: MONTHLY_DISCOVERIES,
  monthlyProposals: MONTHLY_PROPOSALS,
  proposalBusinessDays: PROPOSAL_DAYS,
  monthlyWonDeals: MONTHLY_DEALS,
  monthlyWonDealsStretch: MONTHLY_DEALS_STRETCH,
  minAnnualizedDeal: MIN_DEAL,
  monthlyRevenueMin: MONTHLY_REVENUE_MIN,
  monthlyRevenueTarget: MONTHLY_REVENUE_TARGET,
} = REP_KPI_TARGETS;
const dollars = (n: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(n);
function Goal({
  label,
  value,
  target,
  unit,
  hint,
  money = false,
}: {
  label: string;
  value: number | null;
  target: number;
  unit: string;
  hint?: string;
  money?: boolean;
}) {
  const met = value !== null && value >= target;
  const show = (n: number) => (money ? dollars(n) : n.toLocaleString());
  return (
    <div className="sales-goal">
      <div className="sales-goal-label">
        <span>{label}</span>
        <strong>
          {value === null ? "—" : show(value)} <small>/ {show(target)}</small>
        </strong>
      </div>
      {value === null ? (
        <p>Data unavailable</p>
      ) : (
        <>
          <progress
            aria-label={label}
            max={target}
            value={Math.min(value, target)}
          />
          <p className={met ? "sales-goal-met" : ""}>
            {met
              ? "✓ Goal met"
              : `${show(target - value)} ${
                  money
                    ? ""
                    : target - value === 1
                      ? unit.replace(/s$/, "")
                      : unit
                } remaining`.trim()}
            <span>{Math.round((value / target) * 100)}%</span>
          </p>
        </>
      )}
      {hint ? <p className="sales-goal-hint">{hint}</p> : null}
    </div>
  );
}
export function RepGoals({
  data,
  rows,
}: {
  data: SalesData;
  rows: SalesRow[];
}) {
  const month = new Intl.DateTimeFormat("en-US", {
    timeZone: TIME_ZONE,
    month: "long",
    year: "numeric",
  }).format(new Date(data.range.monthStart));
  const single = data.range.days.length === 1;
  const businessDays = Math.max(1, elapsedBusinessDays(data.range.days));
  const period = single
    ? data.range.days[0]
    : `${data.range.days[0]} – ${data.range.days.at(-1)}`;
  return (
    <section className="sales-panel">
      <div className="sales-section-head">
        <div>
          <h2>Rep KPI goals</h2>
          <p>
            Calls: {period} · Monthly goals: {month} · Pacific Time
          </p>
        </div>
      </div>
      <div className="sales-company-goal">
        <div>
          <strong>
            Company goal · {dollars(COMPANY_ANNUAL_REVENUE_TARGET)} recognized
            revenue / year
          </strong>
          <p>
            Per-rep operating target: {MONTHLY_DEALS}–{MONTHLY_DEALS_STRETCH}{" "}
            sales/mo at {dollars(MIN_DEAL)}+ annualized ·{" "}
            {dollars(MONTHLY_REVENUE_MIN)}/mo min ·{" "}
            {dollars(MONTHLY_REVENUE_TARGET)}/mo target. Equal share across{" "}
            {ROSTER.length} reps remains{" "}
            {dollars(COMPANY_ANNUAL_REVENUE_TARGET / ROSTER.length)} per year.
          </p>
        </div>
        <span>Recognized revenue actuals not connected</span>
      </div>
      <div className="sales-rep-goals">
        {rows.map(({ rep, current }) => {
          const callsOk = data.available.calls && !!rep.userId;
          const days = data.daily.filter((d) => d.rep === rep.slug);
          const metDays = days.filter((d) => d.dials >= DAILY_CALLS).length;
          const dealsOk = data.available.opportunities && !!rep.userId;
          return (
            <article key={rep.slug} className="sales-rep-goal-card">
              <h3>{rep.name}</h3>
              <p className="sales-goal-role">{rep.role}</p>
              <Goal
                label={
                  single
                    ? "Daily outbound calls"
                    : `Outbound calls · ${data.range.days.length} days`
                }
                value={callsOk ? current.dials : null}
                target={DAILY_CALLS * (single ? 1 : businessDays)}
                unit="calls"
                hint={`${DAILY_CALLS} calls per day`}
              />
              {!single && (
                <details className="sales-goal-history">
                  <summary>
                    {callsOk
                      ? `${metDays} / ${data.range.days.length} daily goals met`
                      : "Daily data unavailable"}
                  </summary>
                  <p>
                    Each selected calendar day has a {DAILY_CALLS}-call goal;
                    extra calls on one day do not complete another day’s goal.
                  </p>
                  {callsOk &&
                    days.map((d) => (
                      <div key={d.day}>
                        <span>{d.day}</span>
                        <span>
                          {d.dials} / {DAILY_CALLS}{" "}
                          {d.dials >= DAILY_CALLS
                            ? "✓"
                            : `· ${DAILY_CALLS - d.dials} left`}
                        </span>
                      </div>
                    ))}
                </details>
              )}
              <Goal
                label="Weekly Discovery meetings"
                value={
                  data.available.appointments
                    ? (current.weeklyBooked ?? null)
                    : null
                }
                target={WEEKLY_DISCOVERIES}
                unit="meetings"
                hint={`At least ${WEEKLY_DISCOVERIES} Discoveries per week`}
              />
              <Goal
                label="Monthly Discovery meetings"
                value={
                  data.available.appointments ? (current.monthlyBooked ?? null) : null
                }
                target={MONTHLY_DISCOVERIES}
                unit="meetings"
                hint={`${WEEKLY_DISCOVERIES}/week · ${MONTHLY_DISCOVERIES}/month`}
              />
              <Goal
                label="Monthly proposals sent"
                value={current.monthlyProposals ?? null}
                target={MONTHLY_PROPOSALS}
                unit="proposals"
                hint={`Within ${PROPOSAL_DAYS} business days of qualifying the sales conversation`}
              />
              <Goal
                label="Monthly closed-won deals"
                value={dealsOk ? (current.monthlyWonCount ?? null) : null}
                target={MONTHLY_DEALS}
                unit="deals"
                hint={`${MONTHLY_DEALS}–${MONTHLY_DEALS_STRETCH} wins/mo · ${dollars(MIN_DEAL)}+ annualized per deal`}
              />
              <Goal
                label="Monthly annualized revenue"
                value={dealsOk ? (current.monthlyWon ?? null) : null}
                target={MONTHLY_REVENUE_MIN}
                unit="dollars"
                hint={`${dollars(MONTHLY_REVENUE_MIN)}/mo min · ${dollars(MONTHLY_REVENUE_TARGET)}/mo target`}
                money
              />
              <p className="sales-goal-note">
                Discovery: non-cancelled meetings scheduled this week and this
                month, including future bookings. Proposals: sent this Pacific
                month, within {PROPOSAL_DAYS} business days of qualifying the
                sales conversation. Wins retain original rep credit. Monthly
                revenue follows the header toggle: Full contract is Value ×
                Contract Length, and a missing Contract Length counts as 1
                month.
              </p>
            </article>
          );
        })}
      </div>
    </section>
  );
}
