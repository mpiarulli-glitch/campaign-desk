import { getDb } from "./db";
import { LIFECYCLE_AUTOMATION_SOURCE } from "./email-launch";
import { updateTodo } from "./todos";
import { readAutomationStatus } from "./basecamp";

export function automationAccount(id: string) {
  return getDb()
    .prepare(
      `SELECT t.title, t.status, t.due_date, c.basecamp_project_id AS project,
      EXISTS(SELECT 1 FROM automation_links WHERE flow_id=t.id) AS linked
    FROM todos t JOIN rev_clients c ON c.id=t.client_id WHERE t.id=? AND t.source=?`,
    )
    .get(id, LIFECYCLE_AUTOMATION_SOURCE) as
    | {
        title: string;
        status: string;
        project: string;
        due_date: string | null;
        linked: number;
      }
    | undefined;
}

export function linkAutomation(
  id: string,
  project: string,
  todo: { id: string; listId: string; title: string; done: boolean },
) {
  return getDb().transaction(() => {
    if (!project || automationAccount(id)?.project !== project) return false;
    getDb()
      .prepare(
        `INSERT OR REPLACE INTO automation_links
      (flow_id,project_id,list_id,remote_id,remote_title) VALUES (?,?,?,?,?)`,
      )
      .run(id, project, todo.listId, todo.id, todo.title);
    updateTodo(id, { status: todo.done ? "done" : "open" });
    return true;
  })();
}

export function unlinkAutomation(id: string) {
  getDb().prepare("DELETE FROM automation_links WHERE flow_id=?").run(id);
}

export async function syncAutomations(
  read = readAutomationStatus,
  now = Date.now(),
) {
  const db = getDb();
  const links = db.transaction(() => {
    const rows = db
      .prepare(
        `SELECT flow_id, project_id, remote_id, list_id FROM automation_links
      JOIN todos t ON t.id=flow_id JOIN rev_clients c ON c.id=t.client_id
      WHERE t.source=? AND c.basecamp_project_id=project_id AND checked_at <= ?
      ORDER BY checked_at LIMIT 40`,
      )
      .all(LIFECYCLE_AUTOMATION_SOURCE, now - 50000) as Array<{
      flow_id: string;
      project_id: string;
      remote_id: string;
      list_id: string;
    }>;
    const claim = db.prepare(
      "UPDATE automation_links SET checked_at=? WHERE flow_id=?",
    );
    for (const row of rows) claim.run(now, row.flow_id);
    return rows;
  })();
  let changed = 0;
  let unavailable = 0;
  async function worker() {
    while (links.length) {
      const row = links.shift()!;
      const done = await read(row.project_id, row.remote_id, row.list_id).catch(
        () => null,
      );
      if (done === null) {
        unavailable++;
        continue;
      }
      const current = automationAccount(row.flow_id);
      if (
        current?.project !== row.project_id ||
        !db
          .prepare(
            `SELECT 1 FROM automation_links
        WHERE flow_id=? AND checked_at=? AND remote_id=? AND project_id=? AND list_id=?`,
          )
          .get(row.flow_id, now, row.remote_id, row.project_id, row.list_id)
      )
        continue;
      const status = done ? "done" : "open";
      if (current.status !== status) {
        updateTodo(row.flow_id, { status });
        changed++;
      }
    }
  }
  await Promise.all([worker(), worker(), worker()]);
  const completed = db
    .prepare(
      `SELECT flow_id FROM automation_links JOIN todos ON todos.id=flow_id
    WHERE todos.status='done'`,
    )
    .pluck()
    .all() as string[];
  return { changed, unavailable, completed };
}
