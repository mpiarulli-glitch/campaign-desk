import test from "node:test";
import assert from "node:assert/strict";
import {
  salesPipelines,
  salesOpenDeals,
  SALES_PIPELINE_IDS,
} from "../src/lib/sales/pipelines";
import type { Deal } from "../src/lib/sales/model";
test("pipeline selector includes only verified sales IDs, in requested order, even after renaming", () => {
  const pipelines = [
    { id: "unrelated-onboarding", name: "Luis Gomez's Pipeline", stages: [] },
    ...SALES_PIPELINE_IDS.map((id) => ({
      id,
      name: "Renamed sales pipeline",
      stages: [],
    })),
  ].reverse();
  assert.deepEqual(
    salesPipelines(pipelines).map((p) => p.id),
    [...SALES_PIPELINE_IDS],
  );
  assert.equal(salesPipelines([]).length, 0);
});
test("open pipeline scope excludes onboarding and unrelated stages while retaining Jorge sales deals", () => {
  const deal = (id: string, pipelineId: string, status = "open"): Deal => ({
    id,
    pipelineId,
    status,
    name: id,
    assignedTo: "jorge-owner",
    contactId: "contact",
    pipelineStageId: "stage",
    monetaryValue: 1000,
  });
  const result = salesOpenDeals([
    deal("jorge", SALES_PIPELINE_IDS[2]),
    deal("luis", SALES_PIPELINE_IDS[0]),
    deal("onboard", "onboarding"),
    deal("won", SALES_PIPELINE_IDS[0], "won"),
  ]);
  assert.deepEqual(
    result.map((d) => d.id),
    ["jorge", "luis"],
  );
});
