import { NextResponse } from "next/server";
import { accessSubject, can } from "@/lib/auth";
import { getRevClient, type RevClient } from "@/lib/revenue";

export async function requireLifecycle(): Promise<NextResponse | null> {
  if (!(await can("page.lifecycle"))) {
    return NextResponse.json({ error: "Admins only" }, { status: 401 });
  }
  return null;
}

/** Bulk import stays on an admin session. A view-as session cannot run it. */
export async function requireAdminImport(): Promise<NextResponse | null> {
  const who = await accessSubject();
  if (!who || who.role !== "admin" || who.impersonating) {
    return NextResponse.json({ error: "Admins only" }, { status: 401 });
  }
  return null;
}

export function clientOr404(
  clientId: string
): { client: RevClient; error: null } | { client: null; error: NextResponse } {
  const client = getRevClient(clientId);
  if (!client) {
    return {
      client: null,
      error: NextResponse.json({ error: "Unknown client." }, { status: 404 }),
    };
  }
  return { client, error: null };
}
