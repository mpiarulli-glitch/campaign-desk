import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  agreementSignRate,
  countsFromDocuments,
  countsFromPipeline,
} from "../src/lib/sales/agreements";
import { SalesGhlClient } from "../src/lib/sales/client";
import { closeDbForTests } from "../src/lib/db";
import {
  invalidateSalesCache,
  salesDashboard,
} from "../src/lib/sales/service";
import { dateRange, ROSTER, type Deal, type Pipeline, type Rep } from "../src/lib/sales/model";

const luis: Rep = { ...ROSTER[0], userId: "luis" };
const range = dateRange("This Month", null, null, new Date("2026-12-20T20:00:00Z"));

test("agreement sign rate is signed divided by sent, and blank when none were sent", () => {
  assert.equal(agreementSignRate(6, 3), 50);
  assert.equal(agreementSignRate(0, 0), null);
  assert.equal(agreementSignRate(null, null), null);
});

test("document counts attribute sent and signed agreements to the creating rep", () => {
  const counts = countsFromDocuments(
    [
      {
        id: "a",
        status: ["sent"],
        createdAt: "2026-12-04T18:00:00Z",
        createdBy: "luis",
      },
      {
        id: "b",
        status: ["completed"],
        createdAt: "2026-12-08T18:00:00Z",
        createdBy: "luis",
      },
      {
        id: "c",
        status: ["draft"],
        createdAt: "2026-12-09T18:00:00Z",
        createdBy: "luis",
      },
    ],
    [luis],
    range.start,
    range.end,
  );
  assert.equal(counts.get("luis")?.sent, 2);
  assert.equal(counts.get("luis")?.signed, 1);
  assert.equal(counts.get("luis")?.signRate, 50);
});

test("pipeline fallback counts Agreement Sent stages and treats won deals as signed", () => {
  const pipelines: Pipeline[] = [
    {
      id: "p1",
      name: "Luis",
      stages: [
        { id: "sent", name: "Agreement Sent", position: 1 },
        { id: "won", name: "Closed Won", position: 2 },
      ],
    },
  ];
  const deals: Deal[] = [
    {
      id: "open",
      name: "Open agreement",
      assignedTo: "luis",
      contactId: "c1",
      pipelineId: "p1",
      pipelineStageId: "sent",
      monetaryValue: 1000,
      status: "open",
      lastStageChangeAt: "2026-12-10T18:00:00Z",
    },
    {
      id: "won",
      name: "Signed agreement",
      assignedTo: "luis",
      contactId: "c2",
      pipelineId: "p1",
      pipelineStageId: "won",
      monetaryValue: 1000,
      status: "won",
      lastStatusChangeAt: "2026-12-12T18:00:00Z",
    },
  ];
  const result = countsFromPipeline(
    deals,
    pipelines,
    [luis],
    range.start,
    range.end,
  );
  assert.equal(result.configured, true);
  assert.equal(result.counts.get("luis")?.sent, 2);
  assert.equal(result.counts.get("luis")?.signed, 1);
  assert.equal(result.counts.get("luis")?.signRate, 50);
});

test("missing agreement stages leave counts untracked instead of inventing zeros", () => {
  const result = countsFromPipeline(
    [],
    [{ id: "p1", name: "Luis", stages: [{ id: "d", name: "Discovery", position: 1 }] }],
    [luis],
    range.start,
    range.end,
  );
  assert.equal(result.configured, false);
  assert.equal(result.counts.get("luis")?.sent, null);
});

test("missing Documents scope falls back to pipeline stages without failing the dashboard", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sales-agreements-")),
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
  p.users = async () => [
    { id: "luis", name: "Luis Gomez" },
    { id: "jaycob", name: "Jaycob Forrest" },
    { id: "lauren", name: "Lauren York" },
    { id: "jason", name: "Jason Lucaci" },
    { id: "chris", name: "Chris Evans" },
  ];
  p.opportunities = async () => [
    {
      id: "agr-1",
      name: "Agreement",
      assignedTo: "luis",
      contactId: "c1",
      pipelineId: "I23fwOuvtpASMlY9jTvx",
      pipelineStageId: "stage-sent",
      monetaryValue: 12000,
      status: "open",
      lastStageChangeAt: new Date().toISOString(),
    },
  ];
  p.pipelines = async () => [
    {
      id: "I23fwOuvtpASMlY9jTvx",
      name: "Luis Gomez",
      stages: [{ id: "stage-sent", name: "Agreement Sent", position: 1 }],
    },
  ];
  p.calls = async () => [];
  p.appointments = async () => [];
  p.documents = async () => {
    const error = new Error("GHL 403 on /proposals/document.") as Error & {
      status?: number;
    };
    error.status = 403;
    throw error;
  };
  process.chdir(dir);
  try {
    const result = await salesDashboard(dateRange("This Month"), true);
    assert.equal(result.agreementSource, "pipeline");
    assert.equal(
      result.rows.find((r) => r.rep.slug === "luis")?.current.agreementsSent,
      1,
    );
    assert.match(
      result.warnings.join(" "),
      /documents_contracts\/list.readonly/,
    );
    assert.equal(result.available.opportunities, true);
  } finally {
    Object.assign(p, original);
    invalidateSalesCache();
    closeDbForTests();
    process.chdir(cwd);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
