import { NextResponse } from "next/server";
import { acceptInspirationUpload, addInspiration } from "@/lib/client-desk";
import { clientOr404, requireLifecycle } from "../../_guard";

type Params = { params: Promise<{ clientId: string }> };

export async function POST(request: Request, { params }: Params) {
  const denied = await requireLifecycle();
  if (denied) return denied;
  const { clientId } = await params;
  const found = clientOr404(clientId);
  if (found.error) return found.error;

  const contentType = request.headers.get("content-type") || "";
  if (contentType.includes("multipart/form-data")) {
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    const note = String(form?.get("note") || "");
    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json({ error: "Choose an image." }, { status: 400 });
    }
    const image = acceptInspirationUpload(Buffer.from(await file.arrayBuffer()));
    if (!image) {
      return NextResponse.json(
        { error: "Use a PNG, JPG, WebP, or GIF under 12 MB." },
        { status: 400 }
      );
    }
    const saved = addInspiration(clientId, { note, image });
    if (!saved.ok) return NextResponse.json({ error: saved.error }, { status: 400 });
    return NextResponse.json({ ok: true, id: saved.id });
  }

  const body = (await request.json().catch(() => null)) as { url?: string; note?: string } | null;
  const saved = addInspiration(clientId, {
    url: body?.url || "",
    note: body?.note || "",
  });
  if (!saved.ok) return NextResponse.json({ error: saved.error }, { status: 400 });
  return NextResponse.json({ ok: true, id: saved.id });
}
