import { NextResponse } from "next/server";
import { importClientDeskLinks, parseDeskImportBody } from "@/lib/client-desk";
import { requireAdminImport } from "../_guard";

/**
 * Admin-only. Nothing calls this on startup.
 * Body: { "confirm": "import", "entries": [{ "client", "brand_guide", "strategy", "questionnaire" }] }
 * Re-running is safe: a link already stored for that client and section is skipped.
 */
export async function POST(request: Request) {
  const denied = await requireAdminImport();
  if (denied) return denied;
  const parsed = parseDeskImportBody(await request.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  return NextResponse.json(importClientDeskLinks(parsed.entries));
}
