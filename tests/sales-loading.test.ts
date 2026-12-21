import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SalesGhlClient } from "../src/lib/sales/client";
import { salesDashboard, invalidateSalesCache } from "../src/lib/sales/service";
import { closeDbForTests } from "../src/lib/db";
import { dateRange } from "../src/lib/sales/model";
test("the sales board does not wait for a contact-task sweep", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sales-board-load-")),
    cwd = process.cwd();
  const p = SalesGhlClient.prototype;
  const original = {
    users: p.users,
    opportunities: p.opportunities,
    pipelines: p.pipelines,
    calls: p.calls,
    appointments: p.appointments,
    documents: p.documents,
    tasks: p.tasks,
  };
  let taskCalls = 0;
  p.users = async () => [];
  p.opportunities = async () => [];
  p.pipelines = async () => [];
  p.calls = async () => [];
  p.appointments = async () => [];
  p.documents = async () => [];
  p.tasks = async () => {
    taskCalls++;
    throw new Error("slow task source");
  };
  process.chdir(dir);
  try {
    const result = await salesDashboard(dateRange("Today"), true);
    assert.equal(taskCalls, 0);
    assert.equal(result.available.calls, true);
    assert.equal(result.available.tasks, false);
    assert.equal(
      result.errors.some((e) => e.source === "tasks"),
      false,
    );
  } finally {
    Object.assign(p, original);
    invalidateSalesCache();
    closeDbForTests();
    process.chdir(cwd);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
