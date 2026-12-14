import { NextResponse } from "next/server";
import { deleteDeskEntry, openDeskFile } from "@/lib/client-desk";
import { requireLifecycle } from "../../../_guard";

type Params = { params: Promise<{ clientId: string; entryId: string }> };

function disposition(filename: string, inline: boolean): string {
  const safe = filename.replace(/["\r\n\\]/g, "").slice(0, 120) || "file";
  return `${inline ? "inline" : "attachment"}; filename="${safe}"`;
}

export async function GET(_request: Request, { params }: Params) {
  const denied = await requireLifecycle();
  if (denied) return denied;
  const { clientId, entryId } = await params;
  const file = openDeskFile(clientId, entryId);
  if (!file) return new NextResponse("Not found", { status: 404 });
  return new NextResponse(new Uint8Array(file.buffer), {
    headers: {
      "Content-Type": file.mime,
      "Content-Length": String(file.buffer.length),
      "Content-Disposition": disposition(file.filename, file.inline),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, max-age=3600",
    },
  });
}

export async function DELETE(_request: Request, { params }: Params) {
  const denied = await requireLifecycle();
  if (denied) return denied;
  const { clientId, entryId } = await params;
  const result = deleteDeskEntry(clientId, entryId);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 404 });
  return NextResponse.json({ ok: true });
}
