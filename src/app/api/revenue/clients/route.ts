import { NextResponse } from "next/server";
import { can, getSession } from "@/lib/auth";
import { clientCreateDecision } from "@/lib/client-duplicates";
import { createRevClient, listRevClientCards, listRevClients } from "@/lib/revenue";
import type { BusinessModel } from "@/lib/db";

const MODELS: BusinessModel[] = ["ecomm", "b2b", "home_service"];

export async function GET(request: Request) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if (session.role === "forecast") {
    const clients = listRevClients(false).map((c) => ({
      id: c.id,
      name: c.name,
    }));
    return NextResponse.json({ clients });
  }
  const includeInactive =
    new URL(request.url).searchParams.get("all") === "1";
  return NextResponse.json({ clients: listRevClientCards(includeInactive) });
}

export async function POST(request: Request) {
  if (!(await can("tool.client_edit"))) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = await request.json().catch(() => ({}));
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const businessModel = MODELS.includes(body.businessModel)
    ? (body.businessModel as BusinessModel)
    : "home_service";
  if (!name) {
    return NextResponse.json({ error: "Name is required" }, { status: 400 });
  }
  const decision = clientCreateDecision(name);
  if (decision.action === "archived") {
    return NextResponse.json(
      {
        error: `${decision.client.name} is archived. Unarchive them instead of adding a new client.`,
      },
      { status: 409 }
    );
  }
  if (decision.action === "reuse") {
    return NextResponse.json({ client: decision.client, existing: true });
  }
  const client = createRevClient({
    name,
    businessModel,
    ghlLocationId: typeof body.ghlLocationId === "string" ? body.ghlLocationId : "",
    klaviyoAccount:
      typeof body.klaviyoAccount === "string" ? body.klaviyoAccount : "",
    retainer: typeof body.retainer === "number" ? body.retainer : 0,
    monthlyCost: typeof body.monthlyCost === "number" ? body.monthlyCost : 0,
    ltv: typeof body.ltv === "number" ? body.ltv : null,
  });
  return NextResponse.json({ client }, { status: 201 });
}
