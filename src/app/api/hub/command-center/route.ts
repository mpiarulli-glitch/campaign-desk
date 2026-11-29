import { NextResponse } from "next/server";
import { getSession, isAdminOrSyncAuthenticated } from "@/lib/auth";
import { buildCommandCenter, postCommandCenter, viewerFromSession } from "@/lib/hub-work";

// Campaign Desk Manager reads this with the sync token. Leads use the same
// endpoint from Home. Forecast-only sessions are not a lead desk.
export async function GET(request: Request) {
  if (!(await isAdminOrSyncAuthenticated(request))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.json(buildCommandCenter());
}

export async function POST(request: Request) {
  if (!(await isAdminOrSyncAuthenticated(request))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = (await request.json().catch(() => null)) as {
    op?: string;
    suggestionId?: string;
    id?: string;
    patch?: { assignee?: string; dueOn?: string | null; note?: string; summary?: string };
  } | null;
  const session = await getSession();
  const viewer = viewerFromSession(session);
  const actor = session ? viewer.person || "michael" : "manager";
  const op = body?.op;
  if (op === "enqueue") {
    const suggestionId = (body?.suggestionId || "").trim();
    if (!suggestionId) return NextResponse.json({ error: "Missing suggestion." }, { status: 400 });
    const result = await postCommandCenter({ op, suggestionId, actor });
    return NextResponse.json(result, { status: result.ok ? 200 : 400 });
  }
  if (op === "edit" || op === "dismiss" || op === "execute") {
    const id = (body?.id || "").trim();
    if (!id) return NextResponse.json({ error: "Missing queued action." }, { status: 400 });
    const result =
      op === "edit"
        ? await postCommandCenter({ op, id, actor, patch: body?.patch || {} })
        : await postCommandCenter({ op, id, actor });
    return NextResponse.json(result, { status: result.ok ? 200 : 400 });
  }
  return NextResponse.json({ error: "Unknown command." }, { status: 400 });
}
