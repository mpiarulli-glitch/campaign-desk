import { NextResponse } from "next/server";
import { can } from "@/lib/auth";
import { getVisibleSnapshotAccount } from "@/lib/snapshot";
import { refreshPinnedBasecampItems } from "@/lib/snapshot-departments";
import { listClientSnapshotTodos } from "@/lib/snapshot-basecamp-suggest";

const WEEK_RE = /^\d{4}-\d{2}-\d{2}$/;

// To-dos for the weekly snapshot add row. The fill page filters them in the
// picker the same way forecast filters a client's to-dos as you type.
// The This Week desk also passes week so this same read can refresh pinned
// Basecamp lines. Other pages omit week and only get the picker list.
export async function GET(request: Request) {
  if (!(await can("page.snapshot"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const url = new URL(request.url);
  const clientId = url.searchParams.get("clientId") || "";
  const week = url.searchParams.get("week") || "";
  if (!clientId) {
    return NextResponse.json({ error: "clientId is required" }, { status: 400 });
  }
  if (!getVisibleSnapshotAccount(clientId)) {
    return NextResponse.json({ todos: [], status: "ok" });
  }
  const result = await listClientSnapshotTodos(clientId);
  if (WEEK_RE.test(week) && result.status === "ok" && result.todos.length > 0) {
    try {
      refreshPinnedBasecampItems(
        clientId,
        week,
        result.todos.map((todo) => ({
          sourceKey: todo.sourceKey,
          title: todo.title,
          status: todo.status,
        }))
      );
    } catch {
      // The picker list still returns. The pinned line keeps its stored status.
    }
  }
  return NextResponse.json({
    todos: result.todos,
    status: result.status,
    ...(result.message ? { message: result.message } : {}),
  });
}
