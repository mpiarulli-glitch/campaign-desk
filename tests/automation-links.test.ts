import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

test("automation links follow only their account and keep the last known state", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cd-links-"));
  const cwd = process.cwd();
  process.chdir(tmp);
  t.after(() => {
    process.chdir(cwd);
    fs.rmSync(tmp, { recursive: true, force: true });
  });
  const { getDb, nowIso } = await import("../src/lib/db");
  const { addHubChecklistItem, addClientToHub, buildLifecycleHub } =
    await import("../src/lib/lifecycle-hub");
  const { getTodo, deleteTodo } = await import("../src/lib/todos");
  const { isEmailSmsList } = await import("../src/lib/basecamp");
  const { linkAutomation, unlinkAutomation, syncAutomations } =
    await import("../src/lib/automation-links");
  assert.ok(isEmailSmsList("Email / SMS / LinkedIn / Automations"));
  assert.ok(isEmailSmsList("Email/SMS"));
  assert.ok(!isEmailSmsList("Campaign Review"));
  getDb()
    .prepare(
      `INSERT INTO rev_clients (id,name,basecamp_project_id,active,created_at,updated_at)
    VALUES ('a','Shop','123',1,?,?)`,
    )
    .run(nowIso(), nowIso());
  addClientToHub("a", null);
  const flow = addHubChecklistItem("a", "automation", "Welcome");
  const other = addHubChecklistItem("a", "deliverable", "Another task");
  assert.ok(flow.ok && other.ok);
  const id = flow.item.id;
  const todo = { id: "55", listId: "4", title: "Launch Welcome", done: false };
  assert.equal(linkAutomation(id, "456", todo), false);
  assert.equal(linkAutomation(other.item.id, "123", todo), false);
  getDb()
    .prepare(
      `INSERT INTO rev_clients (id,name,basecamp_project_id,active,created_at,updated_at)
    VALUES ('b','Second Shop','456',1,?,?)`,
    )
    .run(nowIso(), nowIso());
  addClientToHub("b", null);
  const second = addHubChecklistItem("b", "automation", "Welcome");
  assert.ok(second.ok);
  assert.ok(
    linkAutomation(second.item.id, "456", { ...todo, id: "77", listId: "9" }),
  );
  assert.ok(linkAutomation(id, "123", todo));
  assert.equal(
    (
      await syncAutomations(async (project, task, list) => {
        if (project === "456") {
          assert.deepEqual([task, list], ["77", "9"]);
          return false;
        }
        assert.deepEqual([project, task, list], ["123", "55", "4"]);
        return true;
      }, 100000)
    ).changed,
    1,
  );
  assert.equal(getTodo(second.item.id)?.status, "open");
  unlinkAutomation(second.item.id);
  assert.equal(getTodo(id)?.status, "done");
  assert.equal(
    buildLifecycleHub().clients.find((c) => c.id === "a")?.automations[0]
      ?.linkedTitle,
    todo.title,
  );
  assert.equal(
    (await syncAutomations(async () => null, 160000)).unavailable,
    1,
  );
  assert.equal(getTodo(id)?.status, "done");
  await syncAutomations(async () => false, 220000);
  assert.equal(getTodo(id)?.status, "open");
  await syncAutomations(async () => {
    unlinkAutomation(id);
    return true;
  }, 280000);
  assert.equal(getTodo(id)?.status, "open");
  assert.ok(linkAutomation(id, "123", { ...todo, done: true }));
  assert.equal(getTodo(id)?.status, "done");
  const { provisionFlows, planFlow } =
    await import("../src/lib/automation-provision");
  const choices = {
    lists: [
      {
        id: "9",
        title: "Email / SMS",
        label: "Email / SMS",
        setTitle: "ToDos",
      },
    ],
    todos: [] as Array<{
      id: string;
      title: string;
      listId: string;
      list: string;
      done: boolean;
    }>,
  };
  let writes = 0;
  const read = async () => choices;
  const create = async (input: { projectId: string; listId?: string }) => {
    writes++;
    assert.equal(input.projectId, "456");
    assert.equal(input.listId, "9");
    return { ok: true as const, todoId: "788", todoUrl: "", listId: "9" };
  };
  const ids = [second.item.id];
  const preview = await provisionFlows(ids, undefined, read, create);
  assert.equal(preview[0].action, "create");
  assert.equal(writes, 0);
  assert.equal(
    (await provisionFlows(ids, preview, read, create))[0].detail,
    "Created and linked",
  );
  assert.equal(writes, 1);
  assert.deepEqual(await provisionFlows(ids, preview, read, create), []);
  assert.equal(writes, 1);
  assert.equal(planFlow("x", "Welcome", "456", choices).action, "link");
  assert.equal(
    planFlow("x", "Welcome automation", "456", choices).action,
    "review",
  );
  choices.todos[0].done = true;
  assert.equal(planFlow("x", "Welcome", "456", choices).action, "review");
  assert.deepEqual(await provisionFlows([id], undefined, read, create), []);
  deleteTodo(second.item.id);
  deleteTodo(id);
  assert.equal(
    getDb().prepare("SELECT * FROM automation_links").get(),
    undefined,
  );
});
