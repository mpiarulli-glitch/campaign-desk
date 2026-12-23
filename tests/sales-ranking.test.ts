import test from "node:test";
import assert from "node:assert/strict";
import { rankedReps } from "../src/lib/sales/ranking";
import { ROSTER, type SalesRow } from "../src/lib/sales/model";
const available = {
  calls: true,
  opportunities: true,
  appointments: true,
  tasks: true,
};
function row(index: number, dials: number): SalesRow {
  const m = {
    dials,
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
    agreementSignRate: null,
  };
  return {
    rep: { ...ROSTER[index], userId: "user-" + index },
    current: m,
    previous: m,
  };
}
test("winner board gives tied reps equal rank and never invents a zero-activity winner", () => {
  const ranked = rankedReps(
    [row(0, 50), row(1, 50), row(2, 35), row(3, 0)],
    available,
    "dials",
  );
  assert.deepEqual(
    ranked.map((x) => x.rank),
    [1, 1, 3, null],
  );
  assert.equal(
    rankedReps([row(0, 0), row(1, 0)], available, "dials").every(
      (x) => x.rank === null,
    ),
    true,
  );
});
test("winner board excludes unavailable sources and unmapped users from rankings", () => {
  assert.equal(
    rankedReps([row(0, 50)], { ...available, calls: false }, "dials")[0].value,
    null,
  );
  const missing = row(0, 100);
  missing.rep.userId = null;
  assert.equal(rankedReps([missing], available, "dials")[0].rank, null);
  const chris = row(4, 5);
  assert.equal(rankedReps([chris], available, "booked")[0].value, null);
});
