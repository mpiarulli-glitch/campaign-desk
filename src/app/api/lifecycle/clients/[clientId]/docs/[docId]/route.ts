import { NextResponse } from "next/server";
import { deleteDeskDoc, saveDeskDoc } from "@/lib/client-desk-docs";
import { requireLifecycle } from "../../../_guard";

type Params = { params: Promise<{ clientId: string; docId: string }> };

export async function PATCH(request: Request, { params }: Params) {
  const denied = await requireLifecycle();
  if (denied) return denied;
  const { clientId, docId } = await params;
  const body = (await request.json().catch(() => null)) as {
    section?: string;
    title?: string;
    docDate?: string;
    contentMd?: string;
    sourceUrl?: string;
  } | null;
  if (!body) return NextResponse.json({ error: "Nothing to save." }, { status: 400 });
  const saved = saveDeskDoc(clientId, {
    id: docId,
    section: String(body.section || ""),
    title: String(body.title || ""),
    docDate: body.docDate,
    contentMd: body.contentMd,
    sourceUrl: body.sourceUrl,
  });
  if (!saved.ok) return NextResponse.json({ error: saved.error }, { status: 400 });
  return NextResponse.json({ ok: true });
}

export async function DELETE(_request: Request, { params }: Params) {
  const denied = await requireLifecycle();
  if (denied) return denied;
  const { clientId, docId } = await params;
  const result = deleteDeskDoc(clientId, docId);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 404 });
  return NextResponse.json({ ok: true });
}
