import { NextRequest, NextResponse } from "next/server";
import { can, isOwner } from "@/lib/auth";
import { SalesGhlClient } from "@/lib/sales/client";
import { LOCATION_ID } from "@/lib/sales/model";
import { salesConnectionStatus, saveSalesApiKey } from "@/lib/sales/connection";
import { salesDemoEnabled } from "@/lib/sales/demo";
import { invalidateSalesCache } from "@/lib/sales/service";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
export async function GET() {
  if (!(await can("page.sales")))
    return NextResponse.json(
      { error: "Sales access required." },
      { status: 403, headers },
    );
  if (salesDemoEnabled())
    return NextResponse.json(
      {
        configured: true,
        source: "demo",
        updatedAt: null,
        canManage: false,
      },
      { headers },
    );
  return NextResponse.json(
    { ...salesConnectionStatus(), canManage: await isOwner() },
    { headers },
  );
}
export async function POST(request: NextRequest) {
  if (!(await can("page.sales")) || !(await isOwner()))
    return NextResponse.json(
      { error: "Only the account owner can manage the GHL connection." },
      { status: 403, headers },
    );
  const origin = request.headers.get("origin");
  const allowedOrigins = new Set([request.nextUrl.origin]);
  const host = request.headers.get("host");
  if (host) allowedOrigins.add(`${request.nextUrl.protocol}//${host}`);
  if (process.env.NEXT_PUBLIC_APP_URL) {
    try {
      allowedOrigins.add(new URL(process.env.NEXT_PUBLIC_APP_URL).origin);
    } catch {
      /* Ignore an invalid optional app URL. */
    }
  }
  if (origin && !allowedOrigins.has(origin))
    return NextResponse.json(
      { error: "Invalid request origin." },
      { status: 403, headers },
    );
  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid request." },
      { status: 400, headers },
    );
  }
  if (salesDemoEnabled())
    return NextResponse.json(
      { error: "Demo mode uses local fixture data and does not connect to GHL." },
      { status: 400, headers },
    );
  const apiKey = typeof body?.apiKey === "string" ? body.apiKey.trim() : "";
  if (apiKey.length < 20 || apiKey.length > 4096 || /\s/.test(apiKey))
    return NextResponse.json(
      { error: "Enter a valid GHL Private Integration Token." },
      { status: 400, headers },
    );
  try {
    // Confirm the key can read the fixed MEG location before replacing a working connection.
    const result = await new SalesGhlClient(apiKey).get<{
      location: { id: string };
    }>("/locations/" + LOCATION_ID);
    if (result.location?.id !== LOCATION_ID) throw new Error("Wrong location.");
    await new SalesGhlClient(apiKey).pipelines();
  } catch {
    return NextResponse.json(
      {
        error:
          "GHL could not verify this key for the MEG sub-account. Check the token, location and locations.readonly / opportunities.readonly scopes.",
      },
      { status: 400, headers },
    );
  }
  try {
    saveSalesApiKey(apiKey);
    invalidateSalesCache();
  } catch {
    return NextResponse.json(
      {
        error:
          "Unable to save the connection. Check server encryption and database configuration.",
      },
      { status: 503, headers },
    );
  }
  return NextResponse.json(
    { ...salesConnectionStatus(), canManage: true },
    { headers },
  );
}
