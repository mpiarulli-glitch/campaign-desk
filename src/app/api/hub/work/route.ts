import { listOpenFailures } from "@/lib/failures";
import { NextResponse } from "next/server";
import { can, getSession } from "@/lib/auth";
import {
  loadHubHome,
  readHubHome,
  syncHubTodos,
  viewerFromSession,
} from "@/lib/hub-work";

export async function GET() {
  if (!(await can("page.home"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const viewer = viewerFromSession(await getSession());
  const home = await loadHubHome(viewer);
  return NextResponse.json(
    {
      ...home,
      syncAlerts: viewer.isAdmin
        ? listOpenFailures()
            .filter((f) => f.kind === "sync")
            .map((f) => f.subject)
        : [],
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}

export async function POST() {
  if (!(await can("page.home"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const viewer = viewerFromSession(await getSession());
  const synced = await syncHubTodos({ person: viewer.person });
  const home = readHubHome(viewer);
  if (!synced.ok) {
    return NextResponse.json(
      { ...home, error: synced.error || "Refresh failed." },
      { status: 200 },
    );
  }
  return NextResponse.json(home);
}
