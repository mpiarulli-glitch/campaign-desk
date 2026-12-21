"use client";
import { useState } from "react";
import {
  agreementCoaching,
  funnelCoaching,
  repStatusPill,
  type FunnelRate,
} from "@/lib/sales/funnel";
import {
  elapsedBusinessDays,
  TIME_ZONE,
  type SalesData,
  type SalesRow,
} from "@/lib/sales/model";

const money = (v: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(v);
const count = (value: number | null | undefined) =>
  value === null || value === undefined ? "—" : value.toLocaleString();
const rate = (a: number, b: number) =>
  b ? `${((a / b) * 100).toFixed(0)}%` : "—";

function Rate({
  label,
  rate,
  unit = "contacts",
}: {
  label: string;
  rate: FunnelRate | undefined;
  unit?: string;
}) {
  return (
    <div className="sales-spotlight-rate">
      <span>{label}</span>
      <strong>
        {rate?.percent === null || rate?.percent === undefined
          ? "—"
          : `${rate.percent.toFixed(1)}%`}
      </strong>
      <small>
        {rate?.percent !== null && rate?.percent !== undefined
          ? `${count(rate.progressed)} of ${count(rate.from)} ${unit}`
          : rate?.reason || "Unavailable"}
      </small>
    </div>
  );
}

export function RepScorecard({
  data,
  rows,
  fullContract,
}: {
  data: SalesData;
  rows: SalesRow[];
  fullContract: boolean;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const month = new Intl.DateTimeFormat("en-US", {
    timeZone: TIME_ZONE,
    month: "long",
  }).format(new Date(data.range.monthStart));
  const businessDays = elapsedBusinessDays(data.range.days);

  return (
    <section className="sales-scorecard" aria-label="Rep performance scorecard">
      <div className="sales-scorecard-head">
        <div>
          <h2>Rep performance</h2>
          <p>Calls, meetings, wins, and pipeline for every rep.</p>
        </div>
      </div>
      <div className="sales-scorecard-table" role="table">
        <div className="sales-scorecard-cols" role="row">
          <span>Rep</span>
          <span>Calls</span>
          <span>Discoveries</span>
          <span>Strategy</span>
          <span>Agreements</span>
          <span>Closed-won</span>
          <span>Open pipeline</span>
          <span>Status</span>
        </div>
        {rows.map((row) => {
          const { rep, current } = row;
          const funnel = data.funnel?.find((f) => f.slug === rep.slug);
          const callsOk = data.available.calls && !!rep.userId;
          const dealsOk = data.available.opportunities && !!rep.userId;
          const dials = callsOk ? current.dials : null;
          const discoveries = data.available.appointments ? current.booked : null;
          const status = repStatusPill({
            dials,
            monthlyDiscovery: data.available.appointments
              ? current.monthlyBooked
              : null,
            monthlyWins: dealsOk ? current.monthlyWonCount : null,
            calendarLinked: Boolean(rep.calendarId),
            days: businessDays,
          });
          const expanded = open === rep.slug;
          const cues = funnelCoaching({
            dials,
            monthlyDiscovery: data.available.appointments
              ? current.monthlyBooked
              : null,
            weeklyDiscovery: data.available.appointments
              ? current.weeklyBooked
              : null,
            monthlyProposals: current.monthlyProposals,
            monthlyWins: dealsOk ? current.monthlyWonCount : null,
            monthlyRevenue: dealsOk ? current.monthlyWon : null,
            days: businessDays,
          });
          return (
            <div
              className={`sales-scorecard-rep ${expanded ? "is-open" : ""}`}
              key={rep.slug}
            >
              <button
                type="button"
                className="sales-scorecard-row"
                aria-expanded={expanded}
                onClick={() => setOpen(expanded ? null : rep.slug)}
              >
                <span className="sales-scorecard-person">
                  <span className="arena-mini-avatar" data-rep={rep.slug}>
                    {rep.name
                      .split(" ")
                      .map((n) => n[0])
                      .join("")}
                  </span>
                  <span>
                    <strong>{rep.name}</strong>
                    <small>{rep.role}</small>
                  </span>
                </span>
                <span>
                  <strong>{count(dials)}</strong>
                  <small>
                    {dials === null
                      ? "Unavailable"
                      : `${count(current.answers)} answered · ${rate(current.answers, current.dials)}`}
                  </small>
                </span>
                <span>
                  <strong>{count(discoveries)}</strong>
                  <small>
                    {discoveries === null
                      ? "Calendar not linked"
                      : "This period"}
                  </small>
                </span>
                <span>
                  <strong>{count(funnel?.strategyMeetings)}</strong>
                  <small>Proposal meetings</small>
                </span>
                <span>
                  <strong>
                    {current.agreementsSent === null
                      ? "Not tracked"
                      : count(current.agreementsSent)}
                  </strong>
                  <small>
                    {current.agreementsSent === null
                      ? "Source not configured"
                      : current.agreementsSent === 0
                        ? "—"
                        : `${Math.round(current.agreementSignRate || 0)}% signed`}
                  </small>
                </span>
                <span>
                  <strong>{dealsOk ? money(current.wonValue) : "—"}</strong>
                  <small>
                    {dealsOk
                      ? `${current.wonCount} ${current.wonCount === 1 ? "win" : "wins"}`
                      : "Unavailable"}
                  </small>
                </span>
                <span>
                  <strong>{dealsOk ? money(current.openValue) : "—"}</strong>
                  <small>
                    {dealsOk ? `${current.openCount} open` : "Unavailable"}
                  </small>
                </span>
                <span className="sales-status-pill">{status}</span>
              </button>
              {expanded && (
                <div className="sales-spotlight" aria-label={`${rep.name} spotlight`}>
                  <div className="sales-spotlight-rates">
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
                    <Rate
                      label="Agreement → Signed"
                      rate={funnel?.rates.agreementToSigned}
                      unit="signed"
                    />
                  </div>
                  <div className="sales-spotlight-cues">
                    <strong>Coaching</strong>
                    <small>
                      Calls use elapsed business days · monthly goals: {month}
                    </small>
                    <ul>
                      {cues.map((cue) => (
                        <li key={cue}>{cue}</li>
                      ))}
                      <li>
                        {agreementCoaching(
                          current.agreementsSent,
                          current.agreementsSigned,
                        )}
                      </li>
                    </ul>
                    {fullContract && current.wonMissingContract > 0 ? (
                      <p>
                        {current.wonMissingContract} won{" "}
                        {current.wonMissingContract === 1 ? "deal is" : "deals are"}{" "}
                        missing Contract Length.
                      </p>
                    ) : null}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
