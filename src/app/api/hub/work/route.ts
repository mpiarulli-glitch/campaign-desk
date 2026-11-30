import { NextResponse } from "next/server";
import { can, getSession } from "@/lib/auth";
import { loadHubHome, readHubHome, syncHubTodos, viewerFromSession } from "@/lib/hub-work";

export async function GET() {
  if (!(await can("page.home"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const viewer = viewerFromSession(await getSession());
  return NextResponse.json(await loadHubHome(viewer));
}

export async function POST() {
  if (!(await can("page.home"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const viewer = viewerFromSession(await getSession());
  const synced = await syncHubTodos({ person: viewer.person });
  const home = readHubHome(viewer);
  if (!synced.ok) {
    return NextResponse.json({ ...home, error: synced.error || "Refresh failed." }, { status: 200 });
  }
  return NextResponse.json(home);
}
