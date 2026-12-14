import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import {
  importClientDeskDocs,
  parseDeskImportBody,
  previewClientDeskImport,
} from "@/lib/client-desk-docs";
import { requireAdminImport } from "../_guard";

/** Several megabytes: a client can carry a dozen long strategy documents. */
export const maxDuration = 60;
const MAX_BYTES = 16 * 1024 * 1024;
const CLIENT_IMPORT_TOKEN_MIN = 32;

/**
 * Admin session, or `Authorization: Bearer <token>` when `CLIENT_IMPORT_TOKEN`
 * is set, non-empty, and at least 32 characters. A missing, empty, or shorter
 * value turns token auth off and this route stays admin-session only, exactly
 * as before. The token is only read here. Set it on Railway, run the import
 * once, then remove the variable. The token and the Authorization header are
 * never logged.
 *
 * Body: { "confirm": "import", "dry_run"?: true, "entries": [{ client, docs, brand }] }
 * `dry_run: true` returns counts and writes nothing. The same source URL
 * updates that document instead of inserting another. Bodies over 16 MB are refused.
 */
function clientImportTokenAuthorized(request: Request): boolean {
  const expected = process.env.CLIENT_IMPORT_TOKEN;
  if (!expected || expected.length < CLIENT_IMPORT_TOKEN_MIN) return false;
  const header = request.headers.get("authorization");
  if (!header) return false;
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header);
  if (!match) return false;
  const presented = Buffer.from(match[1]);
  const wanted = Buffer.from(expected);
  if (presented.length !== wanted.length) return false;
  try {
    return timingSafeEqual(presented, wanted);
  } catch {
    return false;
  }
}

export async function POST(request: Request) {
  if (!clientImportTokenAuthorized(request)) {
    const denied = await requireAdminImport();
    if (denied) return denied;
  }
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
  if (parsed.dryRun) return NextResponse.json(previewClientDeskImport(parsed.entries));
  return NextResponse.json(importClientDeskDocs(parsed.entries));
}
