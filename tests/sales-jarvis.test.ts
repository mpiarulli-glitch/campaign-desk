import test from "node:test";
import assert from "node:assert/strict";
import {
  answerSalesQuestion,
  buildSalesBriefing,
  isWakePhrase,
  winCallout,
  type SalesBriefInput,
} from "../src/lib/sales/jarvis-brief";
import { ROSTER, type Metrics } from "../src/lib/sales/model";

const metrics = ( partial: Partial<Metrics>): Metrics => ({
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
  ...partial,
});

const input: SalesBriefInput = {
  rangeLabel: "This Month",
  viewLabel: "the full team",
  fullContract: true,
  current: metrics({
    dials: 120,
    answers: 30,
    booked: 8,
    shows: 6,
    elapsedMeetings: 8,
    openValue: 240000,
    openCount: 6,
    wonValue: 180000,
    wonContractValue: 180000,
    wonCount: 2,
  }),
  previous: metrics({ dials: 100, wonValue: 90000, wonContractValue: 90000 }),
  rows: [
    {
      rep: { ...ROSTER[0], userId: "luis" },
      current: metrics({ dials: 40, answers: 12, wonValue: 120000, wonContractValue: 120000, openValue: 50000 }),
      previous: metrics({}),
    },
    {
      rep: { ...ROSTER[1], userId: "jaycob" },
      current: metrics({ dials: 80, answers: 18, wonValue: 60000, wonContractValue: 60000, openValue: 190000 }),
      previous: metrics({}),
    },
  ],
  yearToDate: {
    year: 2026,
    start: "2026-01-01T08:00:00.000Z",
    end: "2027-01-01T08:00:00.000Z",
    wonValue: 2500000,
    wonContractValue: 2500000,
    wonCount: 18,
    missingContract: 0,
    months: [],
  },
  callsReady: true,
  dealsReady: true,
  meetingsReady: true,
};

test("wake phrases include the reel command and a plain Jarvis call", () => {
  assert.equal(isWakePhrase("Wake up, daddy's home"), true);
  assert.equal(isWakePhrase("Hey Jarvis"), true);
  assert.equal(isWakePhrase("what is pipeline"), false);
});

test("briefing reads MEG sales figures and names the leading rep", () => {
  const lines = buildSalesBriefing(input).map((beat) => beat.line).join(" ");
  assert.match(lines, /\$2,500,000/);
  assert.match(lines, /25\.0 percent of the ten million/);
  assert.match(lines, /a 75 percent show rate/);
  assert.match(lines, /\$180,000/);
  assert.match(lines, /120 dials/);
  assert.match(lines, /Luis Gomez leads/);
});

test("a closed deal gets a spoken win line", () => {
  assert.equal(
    winCallout({
      name: "Luis Gomez",
      value: 3000,
      months: 12,
      fullContract: true,
    }),
    "Luis Gomez just closed a deal for $36,000. One step closer to ten million.",
  );
});

test("questions stay on the loaded sales figures", () => {
  assert.match(answerSalesQuestion("How is Jaycob doing?", input)[0].line, /Jaycob Forrest/);
  assert.match(answerSalesQuestion("What is open pipeline?", input)[0].line, /\$240,000/);
  assert.match(answerSalesQuestion("dials", input)[0].line, /120 outbound dials/);
});
