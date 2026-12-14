import { NextResponse } from "next/server";
import { acceptDeskUpload, addDeskFile, addDeskLink } from "@/lib/client-desk";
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
    const section = String(form?.get("section") || "");
    const label = String(form?.get("label") || "");
    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json({ error: "Choose a file." }, { status: 400 });
    }
    const classified = acceptDeskUpload(
      Buffer.from(await file.arrayBuffer()),
      file.type || "",
      file.name || ""
    );
    if (!classified) {
      return NextResponse.json(
        { error: "Use a PDF, Word doc, image, or text file under 12 MB." },
        { status: 400 }
      );
    }
    const saved = addDeskFile(clientId, section, label, classified, file.name || "file");
    if (!saved.ok) return NextResponse.json({ error: saved.error }, { status: 400 });
    return NextResponse.json({ ok: true, id: saved.id });
  }

  const body = (await request.json().catch(() => null)) as {
    section?: string;
    label?: string;
    url?: string;
  } | null;
  if (!body) return NextResponse.json({ error: "Add a link." }, { status: 400 });
  const saved = addDeskLink(
    clientId,
    String(body.section || ""),
    String(body.label || ""),
    String(body.url || "")
  );
  if (!saved.ok) return NextResponse.json({ error: saved.error }, { status: 400 });
  return NextResponse.json({ ok: true, id: saved.id, duplicate: saved.duplicate });
}
