import { NextResponse } from "next/server";
import { saveDeskDoc } from "@/lib/client-desk-docs";
import { clientOr404, requireLifecycle } from "../../_guard";

type Params = { params: Promise<{ clientId: string }> };

export async function POST(request: Request, { params }: Params) {
  const denied = await requireLifecycle();
  if (denied) return denied;
  const { clientId } = await params;
  const found = clientOr404(clientId);
  if (found.error) return found.error;
  const body = (await request.json().catch(() => null)) as {
    section?: string;
    title?: string;
    docDate?: string;
    contentMd?: string;
    sourceUrl?: string;
  } | null;
  if (!body) return NextResponse.json({ error: "Add a document." }, { status: 400 });
  const saved = saveDeskDoc(clientId, {
    section: String(body.section || ""),
    title: String(body.title || ""),
    docDate: body.docDate,
    contentMd: body.contentMd,
    sourceUrl: body.sourceUrl,
  });
  if (!saved.ok) return NextResponse.json({ error: saved.error }, { status: 400 });
  return NextResponse.json({ ok: true, id: saved.id });
}
