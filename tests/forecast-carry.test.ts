import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
test("carryover moves only untouched personal work once across weekends", async (t) => {
  const cwd = process.cwd(),
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "carry-"));
  process.chdir(dir);
  t.after(() => {
    process.chdir(cwd);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const { createTask, getTask } = await import("../src/lib/forecast");
  const { carryOpenWork } = await import("../src/lib/forecast-carry");
  const make = (person = "michael") =>
    createTask({
      person,
      taskDate: "2026-08-21",
      hours: 1,
      notes: "Test",
      startTime: "12:00",
    });
  const eligible = make(),
    other = make("kristine_turner");
  const { getDb } = await import("../src/lib/db");
  for (const set of [
    "completed=1",
    "kind='meeting'",
    "actual_hours=1",
    "tracked_seconds=45",
    "timer_started_at='now'",
    "google_event_id='e'",
  ]) {
    getDb()
      .prepare("UPDATE forecast_tasks SET " + set + " WHERE id=?")
      .run(make().id);
  }
  assert.equal(carryOpenWork("michael", "2026-08-22"), 0);
  assert.equal(carryOpenWork("michael", "2026-08-24"), 1);
  assert.equal(carryOpenWork("michael", "2026-08-24"), 0);
  assert.equal(getTask(eligible.id)?.start_time, "");
  assert.equal(getTask(other.id)?.task_date, "2026-08-21");
});
