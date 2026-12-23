import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import Database from "better-sqlite3";
import { classifyHubWorkType } from "../src/lib/snapshot-basecamp-suggestions";
import { ensureHubWorkSchema } from "../src/lib/hub-work-schema";

const NOW = new Date("2026-11-29T20:00:00Z");
const WEEK = "2026-11-23";

test("hub work type splits email deliverables from automations", () => {
  assert.equal(classifyHubWorkType({ title: "November newsletter" }), "email");
  assert.equal(classifyHubWorkType({ title: "Abandoned cart flow" }), "automation");
  assert.equal(classifyHubWorkType({ title: "Email automation for winback" }), "automation");
  assert.equal(classifyHubWorkType({ title: "Send 04", place: "Emails" }), "email");
  assert.equal(classifyHubWorkType({ title: "Winback", place: "Workflows" }), "automation");
  assert.equal(classifyHubWorkType({ title: "Film the testimonial" }), "other");
});

test("hub tables add missing columns before indexes", () => {
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE basecamp_todos (id TEXT PRIMARY KEY)`);
  db.exec(`CREATE TABLE hub_command_actions (id TEXT PRIMARY KEY)`);
  ensureHubWorkSchema(db);
  const todoCols = db.prepare(`PRAGMA table_info(basecamp_todos)`).all() as Array<{ name: string }>;
  assert.ok(todoCols.some((column) => column.name === "due_on"));
  assert.ok(todoCols.some((column) => column.name === "assignee_slugs"));
  const indexes = db.prepare(`PRAGMA index_list(basecamp_todos)`).all() as Array<{ name: string }>;
  assert.ok(indexes.some((index) => index.name === "idx_bctodos_due"));
  db.prepare(`INSERT INTO basecamp_todos (id, title, due_on, synced_at) VALUES ('t1', 'Hi', '2026-11-30', 'now')`).run();
  const actionCols = db.prepare(`PRAGMA table_info(hub_command_actions)`).all() as Array<{ name: string }>;
  assert.ok(actionCols.some((column) => column.name === "suggestion_id"));
  ensureHubWorkSchema(db);
  db.close();
});

test("hub home cache, contracted match, actions, and command center", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cd-hub-work-"));
  const original = process.cwd();
  process.chdir(tmp);
  t.after(() => {
    process.chdir(original);
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  const { closeDbForTests, getDb, nowIso } = await import("../src/lib/db");
  t.after(() => closeDbForTests());
  const hub = await import("../src/lib/hub-work");
  const { createRevClient, updateRevClient } = await import("../src/lib/revenue");
  const { createCampaign } = await import("../src/lib/campaigns");
  const { createTask } = await import("../src/lib/forecast");

  const stamp = nowIso();
  const swing = createRevClient({ name: "Swing Inn", businessModel: "home_service" });
  const harbor = createRevClient({ name: "Harbor Dental", businessModel: "home_service" });
  const north = createRevClient({ name: "Northwind", businessModel: "home_service" });
  const quiet = createRevClient({ name: "12 Volt Power", businessModel: "home_service" });
  updateRevClient(swing.id, { monthlyEmailQuota: 4, basecampProjectId: "proj-swing" });
  updateRevClient(harbor.id, { monthlyEmailQuota: 1, basecampProjectId: "proj-harbor" });
  updateRevClient(north.id, { monthlyEmailQuota: 2, basecampProjectId: "proj-north" });
  updateRevClient(quiet.id, { monthlyEmailQuota: 0, basecampProjectId: "proj-quiet" });

  const db = getDb();
  db.prepare(
    `INSERT INTO snapshot_deliverables
      (id, client_id, category, team, name, cadence, kind, cadence_unit, active, created_at, updated_at)
     VALUES ('del-news', ?, 'Email', 'email', 'Monthly newsletter', 'monthly', 'recurring', 'monthly', 1, ?, ?)`
  ).run(swing.id, stamp, stamp);
  db.prepare(
    `INSERT INTO snapshot_entries
      (id, deliverable_id, client_id, week_start, basecamp_todo_id, basecamp_todos, created_at, updated_at)
     VALUES ('ent-1', 'del-news', ?, '2026-11-23', 'send-04', ?, ?, ?)`
  ).run(
    swing.id,
    JSON.stringify([{ id: "send-04", projectId: "proj-swing", title: "Send 04", url: "https://3.basecamp.com/send-04", completedAt: "" }]),
    stamp,
    stamp
  );
  db.prepare(
    `INSERT INTO lifecycle_automations
      (id, client_id, name, platform, kind, status, created_at, updated_at)
     VALUES ('auto-1', ?, 'Welcome series', 'klaviyo', 'welcome', 'live', ?, ?)`
  ).run(harbor.id, stamp, stamp);
  db.prepare(
    `INSERT INTO lifecycle_board_cards
      (id, client_id, period, column_key, dismissed, created_at, updated_at)
     VALUES ('card-swing', ?, '2026-11', 'deliverables_met', 0, ?, ?)`
  ).run(swing.id, stamp, stamp);
  db.prepare(
    `INSERT INTO basecamp_client_messages
      (id, project_id, client_id, client_name, title, app_url, created_at, last_client_at, awaiting_reply, synced_at)
     VALUES ('msg-1', 'proj-harbor', ?, 'Harbor Dental', 'Need the new subject line', 'https://3.basecamp.com/msg-1', ?, ?, 1, ?)`
  ).run(harbor.id, stamp, stamp, stamp);

  const linked = createCampaign({
    title: "November newsletter",
    clientName: swing.name,
    clientId: swing.id,
    htmlContent: "<p>Hi</p>",
    boardPeriod: "2026-11",
  });
  db.prepare(`UPDATE campaigns SET internal_review_todo_id = 'news' WHERE id = ?`).run(linked.id);
  const naked = createCampaign({
    title: "Spring promo",
    clientName: swing.name,
    clientId: swing.id,
    htmlContent: "<p>Promo</p>",
    boardPeriod: "2026-11",
  });
  const qa = createCampaign({
    title: "Holiday note",
    clientName: swing.name,
    clientId: swing.id,
    htmlContent: "<p>Note</p>",
    boardPeriod: "2026-11",
  });
  db.prepare(`UPDATE campaigns SET internal_review_todo_id = 'qa-pass' WHERE id = ?`).run(qa.id);
  const northA = createCampaign({
    title: "Northwind broadcast",
    clientName: north.name,
    clientId: north.id,
    htmlContent: "<p>A</p>",
    boardPeriod: "2026-11",
  });
  const northB = createCampaign({
    title: "December newsletter",
    clientName: north.name,
    clientId: north.id,
    htmlContent: "<p>B</p>",
    boardPeriod: "2026-11",
  });
  db.prepare(`UPDATE campaigns SET internal_review_todo_id = 'nw-1', status = 'sent' WHERE id = ?`).run(northA.id);
  db.prepare(`UPDATE campaigns SET internal_review_todo_id = 'nw-2', status = 'scheduled' WHERE id = ?`).run(northB.id);
  const stale = createCampaign({
    title: "Waiting on Swing Inn",
    clientName: swing.name,
    clientId: swing.id,
    htmlContent: "<p>Review</p>",
    boardPeriod: "2026-11",
  });
  const staleAt = new Date(NOW.getTime() - 10 * 86400000).toISOString();
  db.prepare(`UPDATE campaigns SET status = 'in_review', updated_at = ? WHERE id = ?`).run(staleAt, stale.id);

  const collected = hub.collectSyncDrafts({
    person: "michael",
    clients: [
      { id: swing.id, name: swing.name, projectId: "proj-swing" },
      { id: harbor.id, name: harbor.name, projectId: "proj-harbor" },
      { id: north.id, name: north.name, projectId: "proj-north" },
    ],
    assignments: [
      {
        id: "news",
        title: "November newsletter",
        kind: "todo",
        projectId: "proj-swing",
        projectName: "Swing Inn",
        list: "Emails",
        dueOn: "2026-11-30",
        appUrl: "https://3.basecamp.com/news",
      },
    ],
    projects: [
      {
        projectId: "proj-swing",
        todos: [
          { id: "news", title: "November newsletter", listName: "Emails", dueOn: "2026-11-30", appUrl: "https://3.basecamp.com/news" },
          { id: "send-04", title: "Send 04", listName: "General", dueOn: "2026-12-15", appUrl: "https://3.basecamp.com/send-04" },
          { id: "flow", title: "Abandoned cart flow", listName: "Workflows", dueOn: "2026-11-28", appUrl: "https://3.basecamp.com/flow", assigneeNames: ["Piarulli Michael"] },
          { id: "cadence", title: "Email Campaigns 2x/mo", listName: "Emails", dueOn: "2026-11-30", appUrl: "https://3.basecamp.com/cadence" },
          { id: "qa-pass", title: "QA pass", listName: "General", completed: true, completedAt: "2026-11-20T00:00:00Z", appUrl: "https://3.basecamp.com/qa" },
          { id: "film", title: "Film the testimonial", listName: "Video", completed: true, completedAt: "2026-11-20T00:00:00Z", appUrl: "https://3.basecamp.com/film" },
        ],
      },
      {
        projectId: "proj-north",
        todos: [
          { id: "nw-1", title: "Northwind broadcast", completed: false, appUrl: "https://3.basecamp.com/nw-1" },
          { id: "nw-2", title: "December newsletter", completed: false, appUrl: "https://3.basecamp.com/nw-2" },
          { id: "cass-over", title: "Cut the radio spot", dueOn: "2026-11-01", assigneeNames: ["Cassidy Merideth"], appUrl: "https://3.basecamp.com/cass" },
        ],
      },
    ],
  });
  const saved = hub.persistHubSync(collected);
  assert.equal(saved.stored, 9);
  assert.equal(saved.removed, 0);

  const again = hub.collectSyncDrafts({
    person: "michael",
    clients: [{ id: swing.id, name: swing.name, projectId: "proj-swing" }],
    assignments: [],
    projects: [
      {
        projectId: "proj-swing",
        todos: [
          { id: "news", title: "November newsletter", listName: "Emails", dueOn: "2026-11-30", appUrl: "https://3.basecamp.com/news" },
          { id: "send-04", title: "Send 04", listName: "General", dueOn: "2026-12-15" },
          { id: "flow", title: "Abandoned cart flow", listName: "Workflows", dueOn: "2026-11-28", assigneeNames: ["Michael Piarulli"] },
          { id: "cadence", title: "Email Campaigns 2x/mo", listName: "Emails", dueOn: "2026-11-30", appUrl: "https://3.basecamp.com/cadence" },
          { id: "qa-pass", title: "QA pass", completed: true, completedAt: "2026-11-20T00:00:00Z" },
          { id: "film", title: "Film the testimonial", completed: true, completedAt: "2026-11-20T00:00:00Z" },
        ],
      },
    ],
  });
  db.prepare(
    `INSERT INTO basecamp_todos (id, project_id, title, source, synced_at) VALUES ('gone', 'proj-swing', 'Old', 'project', ?)`
  ).run(stamp);
  db.prepare(
    `INSERT INTO basecamp_todos (id, project_id, title, source, synced_at) VALUES ('keep', 'proj-other', 'Keep me', 'assignment', ?)`
  ).run(stamp);
  const pruned = hub.persistHubSync(again);
  assert.ok(pruned.removed >= 1);
  assert.equal(db.prepare(`SELECT id FROM basecamp_todos WHERE id = 'gone'`).get(), undefined);
  assert.ok(db.prepare(`SELECT id FROM basecamp_todos WHERE id = 'keep'`).get());

  const newsTask = createTask({
    person: "michael",
    taskDate: "2026-11-24",
    hours: 40,
    client: "Swing Inn",
    basecampTodoId: "qa-pass",
    basecampProjectId: "proj-swing",
  });
  db.prepare(
    `INSERT INTO forecast_time_logs (id, task_id, person, logged_date, hours, basecamp_time_entry_id, created_at)
     VALUES ('log-qa', ?, 'michael', '2026-11-24', 1.5, '', ?)`
  ).run(newsTask.id, stamp);
  createTask({ person: "cassidy", taskDate: "2026-11-24", hours: 8, client: "Harbor Dental" });
  const nwTask = createTask({
    person: "michael",
    taskDate: "2026-11-25",
    hours: 1,
    client: "Northwind",
    basecampTodoId: "nw-1",
  });
  db.prepare(
    `INSERT INTO forecast_time_logs (id, task_id, person, logged_date, hours, basecamp_time_entry_id, created_at)
     VALUES ('log-nw1', ?, 'michael', '2026-11-25', 1, '', ?)`
  ).run(nwTask.id, stamp);
  const nwTask2 = createTask({
    person: "cassidy",
    taskDate: "2026-11-25",
    hours: 1,
    client: "Northwind",
    basecampTodoId: "nw-2",
  });
  db.prepare(
    `INSERT INTO forecast_time_logs (id, task_id, person, logged_date, hours, basecamp_time_entry_id, created_at)
     VALUES ('log-nw2', ?, 'cassidy', '2026-11-25', 1, '', ?)`
  ).run(nwTask2.id, stamp);

  const lead = { person: "michael", isAdmin: true };
  const todos = hub.allHubTodos(NOW);
  const mine = hub.listHubTodos(lead, NOW);
  assert.ok(mine.some((todo) => todo.id === "news"));
  assert.ok(mine.some((todo) => todo.id === "flow"));
  assert.equal(mine.some((todo) => todo.id === "film"), false);
  assert.equal(mine.some((todo) => todo.id === "cass-over"), false);
  const byId = new Map(todos.map((todo) => [todo.id, todo]));
  assert.equal(byId.get("news")?.workType, "email");
  assert.equal(byId.get("news")?.status, "due_soon");
  assert.equal(byId.get("news")?.contracted, true);
  assert.equal(byId.get("news")?.assigneeSlugs.includes("michael"), true);
  assert.equal(byId.get("flow")?.workType, "automation");
  assert.equal(byId.get("flow")?.status, "overdue");
  assert.equal(byId.get("flow")?.needsTime, true);
  assert.equal(byId.get("send-04")?.workType, "email");
  assert.equal(byId.get("send-04")?.contracted, true);
  assert.equal(byId.get("send-04")?.status, "open");
  assert.equal(byId.get("send-04")?.needsTime, false);
  assert.equal(byId.get("qa-pass")?.workType, "email");
  assert.equal(byId.get("qa-pass")?.loggedHours, 1.5);
  assert.equal(byId.get("qa-pass")?.needsTime, false);
  assert.equal(byId.get("film")?.workType, "other");
  assert.equal(byId.get("film")?.needsTime, true);
  assert.equal(hub.listHubTodos({ person: "roy", isAdmin: false }, NOW).length, 0);

  const contracted = hub.buildContractedCheckIn(NOW);
  const swingRow = contracted.clients.find((client) => client.clientId === swing.id);
  const harborRow = contracted.clients.find((client) => client.clientId === harbor.id);
  const northRow = contracted.clients.find((client) => client.clientId === north.id);
  assert.ok(swingRow);
  assert.equal(swingRow?.met, false);
  assert.equal(swingRow?.boardSaysMet, true);
  assert.equal(swingRow?.email?.quota, 4);
  assert.equal(swingRow?.email?.delivered, 1);
  assert.equal(swingRow?.email?.nakedCampaigns.length, 2);
  assert.ok(swingRow?.email?.nakedCampaigns.some((campaign) => campaign.id === naked.id));
  assert.ok((swingRow?.email?.delivered || 0) < (swingRow?.email?.quota || 0));
  assert.equal(swingRow?.basecampTodo?.title, "Email Campaigns 2x/mo");
  assert.equal(swingRow?.basecampTodo?.completed, false);
  assert.equal(harborRow?.automations[0]?.todoId, null);
  assert.equal(harborRow?.automations[0]?.live, true);
  assert.equal(harborRow?.met, false);
  assert.equal(northRow?.met, true);
  assert.equal(northRow?.email?.delivered, 2);
  assert.equal(northRow?.email?.todosCheckedOff, 0);
  assert.equal(contracted.clients.some((client) => client.clientId === quiet.id), false);

  const ancient = new Date(NOW.getTime() - 90 * 86400000).toISOString();
  const noise = createCampaign({
    title: "Test campaign",
    clientName: swing.name,
    clientId: swing.id,
    htmlContent: "<p>Test</p>",
    boardPeriod: "2026-11",
  });
  db.prepare(`UPDATE campaigns SET status = 'in_review', updated_at = ? WHERE id = ?`).run(staleAt, noise.id);
  const ancientCampaign = createCampaign({
    title: "Old approval",
    clientName: swing.name,
    clientId: swing.id,
    htmlContent: "<p>Old</p>",
    boardPeriod: "2026-11",
  });
  db.prepare(`UPDATE campaigns SET status = 'in_review', updated_at = ? WHERE id = ?`).run(ancient, ancientCampaign.id);
  const draft = createCampaign({
    title: "Still a draft",
    clientName: swing.name,
    clientId: swing.id,
    htmlContent: "<p>Draft</p>",
    boardPeriod: "2026-11",
  });
  db.prepare(
    `INSERT INTO basecamp_client_messages
      (id, project_id, client_id, client_name, title, app_url, created_at, last_client_at, awaiting_reply, synced_at)
     VALUES ('msg-old', 'proj-harbor', ?, 'Harbor Dental', 'Ancient thread', 'https://3.basecamp.com/msg-old', ?, ?, 1, ?)`
  ).run(harbor.id, ancient, ancient, stamp);
  db.prepare(
    `INSERT INTO basecamp_client_messages
      (id, project_id, client_id, client_name, title, app_url, created_at, last_client_at, awaiting_reply, synced_at)
     VALUES ('msg-test', 'proj-harbor', ?, 'Harbor Dental', 'Test thread', 'https://3.basecamp.com/msg-test', ?, ?, 1, ?)`
  ).run(harbor.id, stamp, stamp, stamp);
  void draft;

  const radar = hub.buildHubRadar(lead, NOW);
  assert.equal(radar.overdue, 1);
  assert.equal(radar.dueSoon, 1);
  assert.equal(radar.staleApprovals, 1);
  assert.equal(radar.awaitingReply, 1);
  assert.ok(radar.lines.length <= 8);
  assert.equal(radar.lines.some((line) => line.title === "Cut the radio spot"), false);
  assert.equal(radar.lines.some((line) => line.title === "Test campaign"), false);
  assert.ok(radar.lines.some((line) => line.kind === "approval" && line.href.includes(stale.id)));
  assert.ok(radar.lines.some((line) => line.kind === "thread"));

  db.prepare(
    `INSERT INTO forecast_tasks
       (id, person, task_date, client, notes, hours, start_time, sort_order, created_at, updated_at)
     VALUES ('kristine-full', 'kristine_turner', ?, '', 'Full week', 40, '', 0, ?, ?)`
  ).run(WEEK, stamp, stamp);
  db.prepare(`UPDATE forecast_tasks SET hours = 10 WHERE person = 'michael' AND hours = 40`).run();
  const emailLead = hub.pickAssignee(WEEK);
  assert.equal(emailLead.slug, "michael");
  assert.equal(emailLead.atCapacity, false);
  db.prepare(`UPDATE forecast_tasks SET hours = 40 WHERE person = 'michael' AND hours = 10`).run();
  const assignee = hub.pickAssignee(WEEK);
  assert.notEqual(assignee.slug, "michael");
  assert.ok(assignee.remaining > emailLead.remaining || assignee.remaining >= 30);
  assert.equal(assignee.atCapacity, false);

  const calls: string[] = [];
  const failed = await hub.applyHubTodoAction({
    op: "complete",
    todoId: "flow",
    person: "michael",
    now: NOW,
    deps: { completeTodo: async () => ({ ok: false, error: "nope" }), updateDue: async () => ({ ok: true }), comment: async () => ({ ok: true }) },
  });
  assert.equal(failed.ok, false);
  assert.deepEqual(db.prepare(`SELECT completed FROM basecamp_todos WHERE id = 'flow'`).get(), { completed: 0 });

  const completed = await hub.applyHubTodoAction({
    op: "complete",
    todoId: "flow",
    person: "michael",
    now: NOW,
    deps: {
      completeTodo: async () => {
        calls.push("complete");
        return { ok: true };
      },
      updateDue: async () => ({ ok: true }),
      comment: async () => ({ ok: true }),
    },
  });
  assert.equal(completed.ok, true);
  if (completed.ok) assert.equal(completed.todo.completed, true);

  const dated = await hub.applyHubTodoAction({
    op: "due",
    todoId: "send-04",
    dueOn: "2026-12-01",
    person: "michael",
    now: NOW,
    deps: {
      completeTodo: async () => ({ ok: true }),
      updateDue: async (input) => {
        calls.push(`due:${input.dueOn}`);
        return { ok: true };
      },
      comment: async () => ({ ok: true }),
    },
  });
  assert.equal(dated.ok, true);
  if (dated.ok) assert.equal(dated.todo.dueOn, "2026-12-01");

  let posted = "";
  const commented = await hub.applyHubTodoAction({
    op: "comment",
    todoId: "news",
    body: "Please <b>ship</b> this",
    person: "michael",
    now: NOW,
    deps: {
      completeTodo: async () => ({ ok: true }),
      updateDue: async () => ({ ok: true }),
      comment: async (_project, _todo, html) => {
        posted = html;
        calls.push("comment");
        return { ok: true };
      },
    },
  });
  assert.equal(commented.ok, true);
  assert.match(posted, /&lt;b&gt;ship&lt;\/b&gt;/);
  assert.deepEqual(db.prepare(`SELECT completed FROM basecamp_todos WHERE id = 'news'`).get(), { completed: 0 });
  assert.deepEqual(calls, ["complete", "due:2026-12-01", "comment"]);

  const center = hub.buildCommandCenter(NOW, WEEK);
  const ids = center.suggestions.map((item) => item.id);
  assert.ok(ids.includes(`create:${swing.id}:campaign:${naked.id}`));
  assert.ok(ids.includes(`create:${harbor.id}:automation:auto-1`));
  assert.ok(ids.includes("nudge:flow") || ids.includes("nudge:news"));
  const create = center.suggestions.find((item) => item.id === `create:${harbor.id}:automation:auto-1`);
  assert.equal(create?.assignee, assignee.slug);
  assert.match(create?.capacityNote || "", new RegExp(assignee.label));

  const queued = hub.postCommandCenter({
    op: "enqueue",
    suggestionId: "nudge:news",
    actor: "michael",
    now: NOW,
    weekStart: WEEK,
  });
  const queuedResult = await queued;
  assert.equal(queuedResult.ok, true);
  assert.equal(hub.commandSuggestions(NOW, WEEK).some((item) => item.id === "nudge:news"), false);

  const nudge = hub.listCommandQueue().find((item) => item.suggestionId === "nudge:news");
  assert.ok(nudge);
  const edited = await hub.postCommandCenter({
    op: "edit",
    id: nudge!.id,
    actor: "michael",
    now: NOW,
    weekStart: WEEK,
    patch: { note: "A shorter nudge", dueOn: "2026-12-02" },
  });
  assert.equal(edited.ok, true);
  if (edited.ok && edited.item) assert.equal(edited.item.note, "A shorter nudge");

  const forecastBefore = (db.prepare(`SELECT COUNT(*) AS n FROM forecast_tasks`).get() as { n: number }).n;
  let nudgeComment = "";
  const executed = await hub.postCommandCenter({
    op: "execute",
    id: nudge!.id,
    actor: "michael",
    now: NOW,
    weekStart: WEEK,
    deps: {
      createTodo: async () => {
        throw new Error("a nudge must not create a to-do");
      },
      comment: async (_project, _todo, html) => {
        nudgeComment = html;
        return { ok: true };
      },
      assigneeId: () => 42,
    },
  });
  assert.equal(executed.ok, true);
  assert.match(nudgeComment, /shorter nudge/);
  assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM forecast_tasks`).get() as { n: number }).n, forecastBefore);

  const createdQueue = await hub.postCommandCenter({
    op: "enqueue",
    suggestionId: `create:${harbor.id}:automation:auto-1`,
    actor: "manager",
    now: NOW,
    weekStart: WEEK,
  });
  assert.equal(createdQueue.ok, true);
  const createItem = hub.listCommandQueue().find((item) => item.suggestionId === `create:${harbor.id}:automation:auto-1`);
  assert.ok(createItem);
  let createdTitle = "";
  const made = await hub.postCommandCenter({
    op: "execute",
    id: createItem!.id,
    actor: "manager",
    now: NOW,
    weekStart: WEEK,
    deps: {
      createTodo: async (input) => {
        createdTitle = input.title;
        assert.deepEqual(input.assigneeIds, [42]);
        return { ok: true, todoId: "made-1", todoUrl: "https://3.basecamp.com/made-1" };
      },
      comment: async () => {
        throw new Error("creating a to-do must not comment");
      },
      assigneeId: () => 42,
    },
  });
  assert.equal(made.ok, true);
  assert.equal(createdTitle, "Welcome series");
  assert.equal((db.prepare(`SELECT title FROM basecamp_todos WHERE id = 'made-1'`).get() as { title: string }).title, "Welcome series");
  assert.equal((db.prepare(`SELECT COUNT(*) AS n FROM forecast_tasks`).get() as { n: number }).n, forecastBefore);

  const dismissed = await hub.postCommandCenter({
    op: "enqueue",
    suggestionId: "nudge:flow",
    actor: "michael",
    now: NOW,
    weekStart: WEEK,
  });
  assert.equal(dismissed.ok, true);
  const flowItem = hub.listCommandQueue().find((item) => item.suggestionId === "nudge:flow");
  assert.ok(flowItem);
  const gone = await hub.postCommandCenter({
    op: "dismiss",
    id: flowItem!.id,
    actor: "michael",
    now: NOW,
    weekStart: WEEK,
  });
  assert.equal(gone.ok, true);
  assert.equal(hub.listCommandQueue().some((item) => item.id === flowItem!.id), false);
  assert.equal(hub.commandSuggestions(NOW, WEEK).some((item) => item.id === "nudge:flow"), false);

  const checkedOff = await hub.applyHubTodoAction({
    op: "complete",
    todoId: "cadence",
    person: "michael",
    now: NOW,
    deps: {
      completeTodo: async () => ({ ok: true }),
      updateDue: async () => ({ ok: true }),
      comment: async () => ({ ok: true }),
    },
  });
  assert.equal(checkedOff.ok, true);
  if (checkedOff.ok) assert.equal(checkedOff.todo.completed, true);
  const afterCheck = hub.buildContractedCheckIn(NOW).clients.find((client) => client.clientId === swing.id);
  assert.equal(afterCheck?.basecampTodo?.completed, true);
  assert.equal(afterCheck?.basecampTodo?.title, "Email Campaigns 2x/mo");

  db.prepare(`DELETE FROM basecamp_todos`).run();
  db.prepare(
    `INSERT INTO basecamp_connections
      (person, bc_person_id, bc_name, bc_email, access_token, refresh_token, expires_at, connected_at)
     VALUES ('michael', 5150, 'Piarulli Michael', 'michael@example.com', 'token', 'refresh', 0, ?)`
  ).run(stamp);
  const owner = hub.viewerFromSession({ role: "admin", person: null });
  assert.deepEqual(owner, { person: "michael", isAdmin: true });
  let syncs = 0;
  const open = [
    { id: "mine-name", title: "Send the Friday recap", dueOn: "2026-11-28", assigneeNames: ["Michael Piarulli"], appUrl: "https://3.basecamp.com/mine-name" },
    { id: "mine-id", title: "Review the offer", dueOn: "2026-11-30", assigneeIds: [5150], assigneeNames: ["Michael"], appUrl: "https://3.basecamp.com/mine-id" },
    { id: "not-mine", title: "Client homework", dueOn: "2026-11-28", assigneeNames: ["Michael Smith"], appUrl: "https://3.basecamp.com/not" },
  ];
  for (let index = 0; index < 8; index += 1) {
    open.push({
      id: `extra-${index}`,
      title: `Extra overdue ${index}`,
      dueOn: "2026-11-20",
      assigneeNames: ["Michael Piarulli"],
      appUrl: `https://3.basecamp.com/extra-${index}`,
    });
  }
  const loaded = await hub.loadHubHome(owner, {
    now: NOW,
    sync: async (input) => {
      syncs += 1;
      assert.equal(input.person, "michael");
      return hub.syncHubTodos({
        person: input.person,
        clients: [{ id: swing.id, name: swing.name, projectId: "proj-swing" }],
        loadAssignments: async () => [],
        loadProjectTodos: async () => ({ open, completed: [] }),
      });
    },
  });
  assert.equal(syncs, 1);
  const loadedIds = new Set(loaded.todos.map((todo) => todo.id));
  assert.equal(loadedIds.has("mine-name"), true);
  assert.equal(loadedIds.has("mine-id"), true);
  assert.equal(loadedIds.has("not-mine"), true);
  assert.equal(hub.listHubTodos(owner, NOW).some((todo) => todo.id === "not-mine"), false);
  assert.ok(loaded.todos.length >= 2);
  assert.equal(loaded.radar.overdue, 9);
  assert.equal(loaded.radar.lines.length, 8);
  await hub.loadHubHome(owner, {
    now: NOW,
    sync: async () => {
      syncs += 1;
      return { ok: true, stored: 0, removed: 0 };
    },
  });
  assert.equal(syncs, 1);
  db.prepare(`UPDATE basecamp_todos SET synced_at = '2026-11-01T00:00:00.000Z'`).run();
  await hub.loadHubHome(owner, {
    now: NOW,
    sync: async () => {
      syncs += 1;
      return { ok: true, stored: 0, removed: 0 };
    },
  });
  assert.equal(syncs, 2);
});

test("hub routes stay on Basecamp and do not send mail", () => {
  const lib = fs.readFileSync(path.join("src/lib/hub-work.ts"), "utf8");
  const route = fs.readFileSync(path.join("src/app/api/hub/command-center/route.ts"), "utf8");
  const actions = fs.readFileSync(path.join("src/app/api/hub/work/actions/route.ts"), "utf8");
  const home = fs.readFileSync(path.join("src/components/hub/HubHome.tsx"), "utf8");
  const work = fs.readFileSync(path.join("src/app/api/hub/work/route.ts"), "utf8");
  assert.match(route, /export async function GET/);
  assert.match(route, /export async function POST/);
  assert.match(actions, /applyHubTodoAction/);
  assert.doesNotMatch(lib, /sendEmail|gmail|createTimeEntry|INSERT INTO forecast_tasks/i);
  assert.doesNotMatch(route, /sendEmail|gmail/i);
  assert.match(home, /Open To-Dos/);
  assert.match(home, /Email Deliverables/);
  assert.match(home, /Check off/);
  assert.match(home, /My To-Dos/);
  assert.match(home, /Due This Week/);
  assert.match(home, /Contracted Only/);
  assert.match(home, /Reset filters/);
  assert.match(home, /<select/);
  assert.doesNotMatch(home, /hub-pill/);
  assert.doesNotMatch(home, /hub-kpis/);
  assert.doesNotMatch(home, /Missing to-dos/i);
  assert.doesNotMatch(home, /Command center/);
  assert.doesNotMatch(home, /suggestions\.map/);
  assert.match(work, /loadHubHome/);
  assert.match(lib, /deskDeliveredByClient/);
});
