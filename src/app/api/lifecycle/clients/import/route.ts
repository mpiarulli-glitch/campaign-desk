import { NextResponse } from "next/server";
import { importClientDeskDocs, parseDeskImportBody } from "@/lib/client-desk-docs";
import { requireAdminImport } from "../_guard";

/** Several megabytes: a client can carry a dozen long strategy documents. */
export const maxDuration = 60;
const MAX_BYTES = 16 * 1024 * 1024;

/**
 * Admin-only. Nothing calls this on startup.
 * Body: { "confirm": "import", "entries": [{ client, docs, brand }] }
 * The same source URL updates that document instead of inserting another.
 */
export async function POST(request: Request) {
  const denied = await requireAdminImport();
  if (denied) return denied;
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > MAX_BYTES) {
    return NextResponse.json({ error: "That import is larger than 16 MB." }, { status: 413 });
  }
  const raw = await request.text();
  if (raw.length > MAX_BYTES) {
    return NextResponse.json({ error: "That import is larger than 16 MB." }, { status: 413 });
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    body = null;
  }
  const parsed = parseDeskImportBody(body);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  return NextResponse.json(importClientDeskDocs(parsed.entries));
}
