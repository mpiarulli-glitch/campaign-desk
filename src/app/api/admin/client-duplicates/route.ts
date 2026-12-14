import { NextResponse } from "next/server";
import { listOpenDuplicateGroups, mergeDuplicateGroup } from "@/lib/client-duplicates";
import { getSession } from "@/lib/auth";

// Read-only list of accounts that share a normalized name, and the one
// explicit merge an admin confirms. Nothing calls merge on startup.

async function adminSession() {
  const session = await getSession();
  if (!session || session.role !== "admin") return null;
  return session;
}

export async function GET() {
  if (!(await adminSession())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.json({ groups: listOpenDuplicateGroups() });
}

export async function POST(request: Request) {
  const session = await adminSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = await request.json().catch(() => ({}));
  const survivorId = typeof body.survivorId === "string" ? body.survivorId.trim() : "";
  const confirm = typeof body.confirm === "string" ? body.confirm : "";
  if (!survivorId) {
    return NextResponse.json({ error: "Choose the account to keep." }, { status: 400 });
  }
  if (confirm !== "merge") {
    return NextResponse.json({ error: "Confirm the merge before any account is changed." }, { status: 400 });
  }
  try {
    const result = mergeDuplicateGroup({
      survivorId,
      confirm,
      archivedBy: session.person || "owner",
    });
    return NextResponse.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not merge those accounts.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
