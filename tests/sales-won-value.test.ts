import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SalesGhlClient } from "../src/lib/sales/client";
import { closeDbForTests } from "../src/lib/db";
import {
  invalidateSalesCache,
  salesDashboard,
} from "../src/lib/sales/service";
import { dateRange, type Deal } from "../src/lib/sales/model";
import { recordWon, wonRecords } from "../src/lib/sales/store";

const luisUsers = [
  { id: "luis", name: "Luis Gomez" },
  { id: "jaycob", name: "Jaycob Forrest" },
  { id: "lauren", name: "Lauren York" },
  { id: "jason", name: "Jason Lucaci" },
  { id: "chris", name: "Chris Evans" },
];

const wonDeal = (monetaryValue: number, status: Deal["status"] = "won"): Deal => ({
  id: "mikes-bikes",
  name: "Mikes Bikes",
  assignedTo: "luis",
  contactId: "c-mikes",
  pipelineId: "I23fwOuvtpASMlY9jTvx",
  pipelineStageId: "won",
  monetaryValue,
  status,
  lastStatusChangeAt: "2026-12-19T17:00:00Z",
});

test("a later GHL monetary value edit updates a stored won opportunity on the next sync", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sales-won-value-")),
    cwd = process.cwd();
  const p = SalesGhlClient.prototype;
  const original = {
    users: p.users,
    opportunities: p.opportunities,
    pipelines: p.pipelines,
    calls: p.calls,
    appointments: p.appointments,
    documents: p.documents,
  };
  let currentValue = 120000;
  p.users = async () => luisUsers;
  p.opportunities = async () => [wonDeal(currentValue)];
  p.pipelines = async () => [];
  p.calls = async () => [];
  p.appointments = async () => [];
  p.documents = async () => [];
  process.chdir(dir);
  try {
    const range = dateRange(
      "This Month",
      null,
      null,
      new Date("2026-12-21T20:00:00Z"),
    );
    const first = await salesDashboard(range, true);
    assert.equal(
      first.rows.find((r) => r.rep.slug === "luis")?.current.wonValue,
      120000,
    );
    assert.equal(wonRecords().find((w) => w.id === "mikes-bikes")?.value, 120000);
    assert.equal(
      wonRecords().find((w) => w.id === "mikes-bikes")?.wonAt,
      "2026-12-19T17:00:00Z",
    );

    currentValue = 10000;
    const second = await salesDashboard(range, true);
    const stored = wonRecords().find((w) => w.id === "mikes-bikes");
    assert.equal(stored?.value, 10000);
    assert.equal(stored?.owner, "luis");
    assert.equal(stored?.wonAt, "2026-12-19T17:00:00Z");
    assert.equal(
      second.rows.find((r) => r.rep.slug === "luis")?.current.wonValue,
      10000,
    );
    assert.equal(second.yearToDate?.wonValue, 10000);
  } finally {
    Object.assign(p, original);
    invalidateSalesCache();
    closeDbForTests();
    process.chdir(cwd);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("existing stored won values refresh from live GHL even after the deal leaves won status", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sales-won-value-moved-")),
    cwd = process.cwd();
  const p = SalesGhlClient.prototype;
  const original = {
    users: p.users,
    opportunities: p.opportunities,
    pipelines: p.pipelines,
    calls: p.calls,
    appointments: p.appointments,
    documents: p.documents,
  };
  p.users = async () => luisUsers;
  p.opportunities = async () => [wonDeal(10000, "open")];
  p.pipelines = async () => [];
  p.calls = async () => [];
  p.appointments = async () => [];
  p.documents = async () => [];
  process.chdir(dir);
  try {
    recordWon({
      id: "mikes-bikes",
      owner: "luis",
      value: 120000,
      wonAt: "2026-12-19T17:00:00Z",
    });
    const result = await salesDashboard(
      dateRange("This Month", null, null, new Date("2026-12-21T20:00:00Z")),
      true,
    );
    const stored = wonRecords().find((w) => w.id === "mikes-bikes");
    assert.equal(stored?.value, 10000);
    assert.equal(stored?.owner, "luis");
    assert.equal(stored?.wonAt, "2026-12-19T17:00:00Z");
    assert.equal(
      result.rows.find((r) => r.rep.slug === "luis")?.current.wonValue,
      10000,
    );
  } finally {
    Object.assign(p, original);
    invalidateSalesCache();
    closeDbForTests();
    process.chdir(cwd);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
