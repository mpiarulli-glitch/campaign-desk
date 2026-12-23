import test from "node:test";
import assert from "node:assert/strict";
import {
  COMPANY_MONTHLY_REVENUE_TARGET,
  REP_KPI_TARGETS,
  yearToDate,
} from "../src/lib/sales/model";
import { yearPace } from "../src/components/sales/GoalProgress";

const won = [
  { value: 3000, wonAt: "2026-01-01T09:00:00Z", contractMonths: 12 }, // Jan 1, 1am Pacific
  { value: 5000, wonAt: "2026-12-19T19:00:00Z", contractMonths: null },
  { value: 9000, wonAt: "2026-01-01T07:30:00Z", contractMonths: 6 }, // Dec 31, 11:30pm Pacific
];

test("progress to $10M counts the current Pacific year only", () => {
  const ytd = yearToDate(won, new Date("2026-12-19T20:00:00Z"));
  assert.equal(ytd.year, 2026);
  assert.equal(ytd.wonCount, 2);
  assert.equal(ytd.wonValue, 8000);
  assert.equal(ytd.wonContractValue, 3000 * 12 + 5000);
  assert.equal(ytd.missingContract, 1);
});

test("progress resets to zero when January starts in Pacific time", () => {
  // 12:30am Jan 1 2027 Pacific is 08:30 UTC.
  const ytd = yearToDate(won, new Date("2027-01-01T08:30:00Z"));
  assert.equal(ytd.year, 2027);
  assert.equal(ytd.wonCount, 0);
  assert.equal(ytd.wonValue, 0);
  // Still Dec 31 2026 in Pacific at 07:30 UTC.
  assert.equal(yearToDate(won, new Date("2027-01-01T07:30:00Z")).year, 2026);
});

test("pace marker moves from 0 to 1 across the year", () => {
  const ytd = yearToDate([], new Date("2026-07-02T19:00:00Z"));
  const pace = yearPace(ytd, new Date("2026-07-02T19:00:00Z"));
  assert.ok(pace > 0.49 && pace < 0.51, String(pace));
  assert.equal(yearPace(ytd, new Date("2025-06-01T00:00:00Z")), 0);
});

test("monthly progress buckets follow Pacific months and the even $10M pace", () => {
  const ytd = yearToDate(won, new Date("2026-12-19T20:00:00Z"));
  assert.equal(ytd.months.length, 12);
  assert.equal(ytd.months[0].label, "Jan");
  assert.equal(ytd.months[11].label, "Dec");
  assert.equal(ytd.months[0].wonValue, 3000);
  assert.equal(ytd.months[0].wonContractValue, 36000);
  assert.equal(ytd.months[11].wonValue, 5000);
  assert.equal(
    ytd.months.reduce((sum, month) => sum + month.wonValue, 0),
    ytd.wonValue,
  );
  assert.equal(COMPANY_MONTHLY_REVENUE_TARGET, 10_000_000 / 12);
});

test("Road To $10M and Monthly Progress use Value × Contract Length", () => {
  const lucaci = [
    {
      value: 2500,
      wonAt: "2026-12-20T19:00:00Z",
      contractMonths: 6,
    },
    {
      value: 2500,
      wonAt: "2026-12-18T19:00:00Z",
      contractMonths: null,
    },
  ];
  const ytd = yearToDate(lucaci, new Date("2026-12-21T20:00:00Z"));
  assert.equal(ytd.wonValue, 5000);
  assert.equal(ytd.wonContractValue, 17500);
  assert.equal(ytd.months[11].wonValue, 5000);
  assert.equal(ytd.months[11].wonContractValue, 17500);
  assert.equal(ytd.missingContract, 1);
});

test("rep operating targets match the new daily, discovery, proposal, and revenue quotas", () => {
  assert.equal(REP_KPI_TARGETS.dailyCalls, 50);
  assert.equal(REP_KPI_TARGETS.weeklyDiscoveries, 5);
  assert.equal(REP_KPI_TARGETS.monthlyDiscoveries, 20);
  assert.equal(REP_KPI_TARGETS.monthlyProposals, 9);
  assert.equal(REP_KPI_TARGETS.proposalBusinessDays, 3);
  assert.equal(REP_KPI_TARGETS.monthlyWonDeals, 2);
  assert.equal(REP_KPI_TARGETS.monthlyWonDealsStretch, 3);
  assert.equal(REP_KPI_TARGETS.minAnnualizedDeal, 60_000);
  assert.equal(REP_KPI_TARGETS.monthlyRevenueMin, 120_000);
  assert.equal(REP_KPI_TARGETS.monthlyRevenueTarget, 180_000);
});
