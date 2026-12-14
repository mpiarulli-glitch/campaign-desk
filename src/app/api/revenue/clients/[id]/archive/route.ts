import { NextResponse } from "next/server";
import { isAdminAuthenticated, sessionActor } from "@/lib/auth";
import { applyClientArchive } from "@/lib/client-archive";

type Params = { params: Promise<{ id: string }> };

// Admin-only. Archive hides the client from active lists. Unarchive puts the
// same row back. Neither deletes campaigns, snapshots, or anything else.
export async function POST(request: Request, { params }: Params) {
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const result = applyClientArchive({
    id,
    archived: body.archived,
    isAdmin: await isAdminAuthenticated(),
    actor: await sessionActor(),
  });
  return NextResponse.json(result.body, { status: result.status });
}
