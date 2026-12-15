import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

test("finish selected logs first, closes only the chosen item and handles retries", async (t) => {
  const cwd = process.cwd(),
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "finish-"));
  process.chdir(dir);
  t.after(() => {
    process.chdir(cwd);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const calls: string[] = [];
  let timeOK = true,
    closeOK = true,
    connected = true;
  function mock(name: string, exports: object) {
    const key = require.resolve(name),
      old = require.cache[key];
    require.cache[key] = { exports } as NodeModule;
    t.after(() => {
      require.cache[key] = old;
    });
  }
  mock("../src/lib/auth", { isForecastAuthenticated: async () => true });
  mock("../src/lib/basecamp", {
    asPerson: (person: string) => person,
    basecampConnected: () => true,
    hasConnection: () => connected,
    createTimeEntry: async (
      id: string,
      entry: { hours: number },
      person: string,
    ) => {
      calls.push("time " + id + " " + entry.hours + " " + person);
      return { ok: timeOK, entryId: "55" };
    },
    completeTodo: async (_: string, id: string) => {
      calls.push("close " + id);
      return { ok: closeOK };
    },
    setForecastStepCompletion: async (_: string, id: string) => {
      calls.push("step " + id);
      return { ok: true };
    },
    ensureForecastTodo: async (
      _: string,
      _n: string,
      _p: string,
      list: string,
    ) => {
      calls.push("list " + list);
      return { id: "99" };
    },
  });
  const { createTask, getTask } = await import("../src/lib/forecast");
  const { PATCH } = await import("../src/app/api/forecast/[person]/[id]/route");
  const common = {
    person: "michael",
    taskDate: "2026-12-15",
    hours: 1,
    basecampProjectId: "11",
    basecampTodoId: "22",
    notes: "Test",
  };
  const finish = async (task: ReturnType<typeof createTask>, hours = 1) =>
    PATCH(
      new Request("http://localhost", {
        method: "PATCH",
        body: JSON.stringify({
          finishSelected: {
            date: task.task_date,
            logged: task.actual_hours,
            todo: task.basecamp_todo_id,
            project: task.basecamp_project_id,
            step: task.basecamp_step_id,
            hours,
          },
        }),
      }),
      { params: Promise.resolve({ person: task.person, id: task.id }) },
    );
  const row = createTask(common);
  connected = false;
  assert.equal((await finish(row)).status, 409);
  connected = true;
  assert.equal((await finish(row, -1)).status, 400);
  assert.equal(
    (await finish(createTask({ ...common, kind: "meeting" }))).status,
    409,
  );
  assert.deepEqual(calls, []);
  timeOK = false;
  assert.equal((await finish(row)).status, 502);
  assert.equal(getTask(row.id)?.actual_hours, 0);
  assert.deepEqual(calls, ["time 22 1 michael"]);
  timeOK = true;
  closeOK = false;
  assert.equal((await finish(row)).status, 502);
  assert.equal(getTask(row.id)?.completed, 0);
  assert.equal(getTask(row.id)?.actual_hours, 1);
  assert.equal((await finish(row)).status, 409);
  closeOK = true;
  assert.equal((await finish(getTask(row.id)!, 0)).status, 200);
  assert.equal(getTask(row.id)?.completed, 1);
  assert.deepEqual(calls, [
    "time 22 1 michael",
    "time 22 1 michael",
    "close 22",
    "close 22",
  ]);
  calls.length = 0;
  const step = createTask({ ...common, basecampStepId: "88" });
  const responses = await Promise.all([finish(step, 0.5), finish(step, 0.5)]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
  assert.deepEqual(calls, ["time 22 0.5 michael", "step 88"]);
  calls.length = 0;
  await finish(
    createTask({ ...common, basecampTodoId: "", basecampTodolistId: "44" }),
  );
  assert.deepEqual(calls, ["list 44", "time 99 1 michael", "close 99"]);
});
