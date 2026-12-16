import { emailAutomationChoices, createAssignedTodo } from "./basecamp";
import { automationAccount, linkAutomation } from "./automation-links";
import { getDb } from "./db";

type Choices = Awaited<ReturnType<typeof emailAutomationChoices>>;
type Action = "link" | "create" | "review";
export type Plan = {
  id: string;
  title: string;
  action: Action;
  detail: string;
  project: string;
  listId: string;
  todoId: string;
};

function normalize(title: string) {
  return title
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function planFlow(
  id: string,
  title: string,
  project: string,
  { lists, todos }: Choices,
): Plan {
  const plan: Plan = {
    id,
    title,
    project,
    action: "review",
    detail: "Check the Email/SMS list",
    listId: "",
    todoId: "",
  };
  const key = normalize(title);
  if (!key || lists.length !== 1) return plan;
  const matches = todos.filter((t) => normalize(t.title) === key);
  if (matches.length === 1 && !matches[0].done) {
    const hit = matches[0];
    return {
      ...plan,
      action: "link",
      detail: hit.list,
      listId: hit.listId,
      todoId: hit.id,
    };
  }
  const terms = key
    .split(" ")
    .filter(
      (w) =>
        w.length > 2 &&
        !["automation", "flow", "email", "series", "sms", "the"].includes(w),
    );
  if (
    matches.length ||
    todos.some((t) => {
      const name = normalize(t.title);
      return (
        name.includes(key) ||
        key.includes(name) ||
        terms.some((word) => name.split(" ").includes(word))
      );
    })
  )
    return {
      ...plan,
      detail: "Possible existing to-do. Use Link to-do to check.",
    };
  return {
    ...plan,
    action: "create",
    detail: lists[0].label,
    listId: lists[0].id,
  };
}

// Serialise the read-before-create check within each project.
const working = new Set<string>();
export async function provisionFlows(
  ids: string[],
  expected?: Plan[],
  read = emailAutomationChoices,
  create = createAssignedTodo,
) {
  const project = automationAccount(ids[0])?.project;
  if (!project) throw new Error("Connect the account to Basecamp first.");
  if (working.has(project))
    throw new Error("Account is already syncing. Try again shortly.");
  working.add(project);
  try {
    const choices = await read(project, true);
    const result: Plan[] = [];
    for (const id of new Set(ids)) {
      const flow = automationAccount(id);
      if (
        !flow ||
        flow.project !== project ||
        flow.status !== "open" ||
        flow.linked
      )
        continue;
      const plan = planFlow(id, flow.title, project, choices);
      const previous = expected?.find((p) => p.id === id);
      if (!expected || plan.action === "review") {
        result.push(plan);
        continue;
      }
      if (
        !previous ||
        previous.project !== project ||
        previous.title !== flow.title ||
        previous.listId !== plan.listId ||
        previous.action !== plan.action ||
        previous.todoId !== plan.todoId
      ) {
        result.push({
          ...plan,
          action: "review",
          detail: "List or flow changed. Check again.",
        });
        continue;
      }
      if (plan.action === "create") {
        const saved = await create({
          projectId: project,
          listId: plan.listId,
          title: flow.title,
          assigneeIds: [],
          notify: false,
          dueOn: flow.due_date,
        });
        if (!saved.ok) {
          result.push({
            ...plan,
            action: "review",
            detail:
              "Could not confirm creation. Check Basecamp before retrying.",
          });
          continue;
        }
        plan.todoId = saved.todoId;
        choices.todos.push({
          id: saved.todoId,
          title: flow.title,
          done: false,
          list: plan.detail,
          listId: plan.listId,
        });
      }
      const current = automationAccount(id);
      if (
        current?.status !== "open" ||
        current.linked ||
        current.title !== plan.title ||
        getDb()
          .prepare(
            "SELECT 1 FROM automation_links WHERE project_id=? AND remote_id=?",
          )
          .get(project, plan.todoId) ||
        !linkAutomation(id, project, {
          id: plan.todoId,
          title: flow.title,
          listId: plan.listId,
          done: false,
        })
      ) {
        result.push({
          ...plan,
          action: "review",
          detail: "Check this link manually.",
        });
      } else
        result.push({
          ...plan,
          detail: plan.action === "create" ? "Created and linked" : "Linked",
        });
    }
    return result;
  } finally {
    working.delete(project);
  }
}
