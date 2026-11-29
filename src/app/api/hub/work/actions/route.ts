import { NextResponse } from "next/server";
import { can, getSession } from "@/lib/auth";
import { applyHubTodoAction, viewerFromSession } from "@/lib/hub-work";

export async function POST(request: Request) {
  if (!(await can("page.home"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = (await request.json().catch(() => null)) as {
    op?: string;
    todoId?: string;
    dueOn?: string | null;
    body?: string;
  } | null;
  const op = body?.op;
  const todoId = (body?.todoId || "").trim();
  if ((op !== "complete" && op !== "due" && op !== "comment") || !todoId) {
    return NextResponse.json({ error: "Missing to-do action." }, { status: 400 });
  }
  const viewer = viewerFromSession(await getSession());
  const result = await applyHubTodoAction({
    op,
    todoId,
    dueOn: body?.dueOn,
    body: body?.body,
    person: viewer.person,
  });
  if (!result.ok) return NextResponse.json(result, { status: 400 });
  return NextResponse.json(result);
}
