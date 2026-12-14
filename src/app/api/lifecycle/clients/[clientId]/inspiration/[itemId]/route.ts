import { NextResponse } from "next/server";
import { deleteInspiration, openInspirationFile } from "@/lib/client-desk";
import { requireLifecycle } from "../../../_guard";

type Params = { params: Promise<{ clientId: string; itemId: string }> };

export async function GET(_request: Request, { params }: Params) {
  const denied = await requireLifecycle();
  if (denied) return denied;
  const { clientId, itemId } = await params;
  const file = openInspirationFile(clientId, itemId);
  if (!file) return new NextResponse("Not found", { status: 404 });
  return new NextResponse(new Uint8Array(file.buffer), {
    headers: {
      "Content-Type": file.mime,
      "Content-Length": String(file.buffer.length),
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, max-age=3600",
    },
  });
}

export async function DELETE(_request: Request, { params }: Params) {
  const denied = await requireLifecycle();
  if (denied) return denied;
  const { clientId, itemId } = await params;
  const result = deleteInspiration(clientId, itemId);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 404 });
  return NextResponse.json({ ok: true });
}
