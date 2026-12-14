import { NextResponse } from "next/server";
import { loadClientDesk } from "@/lib/client-desk";
import { saveDeskBrand, type DeskBrandInput } from "@/lib/client-desk-docs";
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
  const body = (await request.json().catch(() => null)) as { brand?: DeskBrandInput } | null;
  if (!body?.brand) return NextResponse.json({ error: "Nothing to save." }, { status: 400 });
  const saved = saveDeskBrand(clientId, body.brand);
  if (!saved.ok) return NextResponse.json({ error: saved.error }, { status: 400 });
  return NextResponse.json({ ok: true });
}
