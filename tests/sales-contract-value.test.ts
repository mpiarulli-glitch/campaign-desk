import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  contractMonths,
  dateRange,
  fullContractValue,
  ROSTER,
  type Deal,
  type Rep,
} from "../src/lib/sales/model";
import { metrics } from "../src/lib/sales/service";

const deal = (customFields: Deal["customFields"]): Deal => ({
  id: "d",
  name: "Deal",
  contactId: "c",
  pipelineId: "p",
  pipelineStageId: "s",
  monetaryValue: 3000,
  status: "won",
  customFields,
});

test("contract length reads the configured field in any GHL value shape", () => {
  assert.equal(contractMonths(deal([{ id: "f", fieldValueNumber: 12 }]), "f"), 12);
  assert.equal(contractMonths(deal([{ id: "f", fieldValue: "6" }]), "f"), 6);
  assert.equal(contractMonths(deal([{ id: "f", fieldValueString: " 24 " }]), "f"), 24);
  assert.equal(contractMonths(deal([{ id: "f", fieldValue: "6 months" }]), "f"), 6);
  assert.equal(
    contractMonths(deal([{ id: "other", name: "Contract Length", fieldValue: 6 }]), null),
    6,
  );
  assert.equal(
    contractMonths(deal([{ id: "other", key: "contract_length", value: "6" }]), null),
    6,
  );
  assert.equal(
    contractMonths(
      deal([{ id: "other", fieldKey: "opportunity.contractLength", field_value: "12" }]),
      null,
    ),
    12,
  );
  assert.equal(contractMonths(deal([{ id: "other", fieldValue: 12 }]), "f"), null);
  assert.equal(contractMonths(deal([{ id: "f", fieldValue: "" }]), "f"), null);
  assert.equal(contractMonths(deal([{ id: "f", fieldValue: 0 }]), "f"), null);
  assert.equal(contractMonths(deal([{ id: "f", fieldValue: 12 }]), null), null);
});

test("full contract value multiplies by months and falls back to the deal value", () => {
  assert.equal(fullContractValue(2500, 6), 15000);
  assert.equal(fullContractValue(5000, 12), 60000);
  assert.equal(fullContractValue(3000, 12), 36000);
  assert.equal(fullContractValue(2500, null), 2500);
  assert.equal(fullContractValue(2500, 0), 2500);
});

test("rep monthly revenue uses Value × Contract Length for a $2,500 / 6-month deal", async () => {
  const rep: Rep = { ...ROSTER[3], userId: "jason" };
  const range = dateRange("This Month", null, null, new Date("2026-12-21T20:00:00Z"));
  const withLength = metrics(
    rep,
    [],
    [],
    [],
    [
      {
        id: "lucaci",
        owner: "jason",
        value: 2500,
        wonAt: "2026-12-20T19:00:00Z",
        contractMonths: 6,
      },
    ],
    range.start,
    range.end,
    range,
  );
  assert.equal(withLength.monthlyWon, 2500);
  assert.equal(withLength.monthlyWonContractValue, 15000);
  const missing = metrics(
    rep,
    [],
    [],
    [],
    [
      {
        id: "lucaci",
        owner: "jason",
        value: 2500,
        wonAt: "2026-12-20T19:00:00Z",
        contractMonths: null,
      },
    ],
    range.start,
    range.end,
    range,
  );
  assert.equal(missing.monthlyWonContractValue, 2500);
});

test("ledger keeps contract length and monetary value current without changing sales credit", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sales-contract-")),
    cwd = process.cwd();
  const { recordWon, wonRecords, setWonContractMonths, celebrationWins } =
    await import("../src/lib/sales/store");
  const { closeDbForTests } = await import("../src/lib/db");
  process.chdir(dir);
  try {
    recordWon(
      { id: "k1", owner: "u1", value: 3000, wonAt: "2026-12-19T19:00:00Z" },
      "2026-12-19T19:01:00.000Z",
    );
    assert.equal(wonRecords().find((w) => w.id === "k1")?.contractMonths, null);
    setWonContractMonths("k1", 12);
    recordWon({ id: "k1", owner: "other", value: 1, wonAt: "2026-12-20T00:00:00Z", contractMonths: 6 });
    const row = wonRecords().find((w) => w.id === "k1");
    assert.equal(row?.owner, "u1");
    assert.equal(row?.value, 1);
    assert.equal(row?.wonAt, "2026-12-19T19:00:00Z");
    assert.equal(row?.contractMonths, 6);
    assert.equal(
      celebrationWins("2026-12-19T19:00:00.000Z", new Date("2026-12-19T20:00:00Z"))[0]
        ?.contractMonths,
      6,
    );
  } finally {
    closeDbForTests();
    process.chdir(cwd);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
