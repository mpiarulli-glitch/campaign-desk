import { NextResponse } from "next/server";
import { loadClientDesk, saveBrandFields, saveDeskText } from "@/lib/client-desk";
import { clientOr404, requireLifecycle } from "../_guard";

type Params = { params: Promise<{ clientId: string }> };

export async function GET(request: Request, { params }: Params) {
  const denied = await requireLifecycle();
  if (denied) return denied;
  const { clientId } = await params;
  const period = new URL(request.url).searchParams.get("period");
  const desk = loadClientDesk(clientId, period);
  if (!desk) return NextResponse.json({ error: "Unknown client." }, { status: 404 });
  return NextResponse.json(desk);
}

export async function PATCH(request: Request, { params }: Params) {
  const denied = await requireLifecycle();
  if (denied) return denied;
  const { clientId } = await params;
  const found = clientOr404(clientId);
  if (found.error) return found.error;
  const body = (await request.json().catch(() => null)) as {
    section?: string;
    body?: string;
    colors?: string;
    fonts?: string;
  } | null;
  if (!body) return NextResponse.json({ error: "Nothing to save." }, { status: 400 });
  if (typeof body.section === "string") {
    const saved = saveDeskText(clientId, body.section, typeof body.body === "string" ? body.body : "");
    if (!saved.ok) return NextResponse.json({ error: saved.error }, { status: 400 });
    return NextResponse.json({ ok: true });
  }
  if (typeof body.colors === "string" || typeof body.fonts === "string") {
    const saved = saveBrandFields(clientId, {
      colors: typeof body.colors === "string" ? body.colors : undefined,
      fonts: typeof body.fonts === "string" ? body.fonts : undefined,
    });
    if (!saved.ok) return NextResponse.json({ error: saved.error }, { status: 400 });
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: "Nothing to save." }, { status: 400 });
}
