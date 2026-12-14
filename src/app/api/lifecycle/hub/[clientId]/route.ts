import { NextResponse } from "next/server";
import { can } from "@/lib/auth";
import { assignEmailOwner } from "@/lib/email-owner-assign";
import { removeClientFromHub, setHubClientQuota } from "@/lib/lifecycle-hub";
import { getRevClient } from "@/lib/revenue";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ clientId: string }> }
) {
  if (!(await can("page.lifecycle"))) {
    return NextResponse.json({ error: "Admins only" }, { status: 401 });
  }
  const { clientId } = await params;
  if (!getRevClient(clientId)) {
    return NextResponse.json({ error: "Unknown client." }, { status: 404 });
  }
  const body = await request.json().catch(() => ({}));
  const hasQuota = typeof body.quota === "number" && Number.isFinite(body.quota);
  const hasOwner = typeof body.emailOwner === "string";
  if (!hasQuota && !hasOwner) {
    return NextResponse.json({ error: "Nothing to save." }, { status: 400 });
  }
  if (hasOwner) {
    const saved = assignEmailOwner(clientId, body.emailOwner);
    if (!saved.ok) return NextResponse.json({ error: saved.error }, { status: 400 });
  }
  if (hasQuota) {
    const ok = setHubClientQuota(clientId, body.quota);
    if (!ok) return NextResponse.json({ error: "Could not save that quota." }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ clientId: string }> }
) {
  if (!(await can("page.lifecycle"))) {
    return NextResponse.json({ error: "Admins only" }, { status: 401 });
  }
  const { clientId } = await params;
  const result = removeClientFromHub(clientId);
  if (!result.ok) {
    const status = result.error === "Unknown client." ? 404 : 400;
    return NextResponse.json({ error: result.error }, { status });
  }
  return NextResponse.json({ ok: true });
}
