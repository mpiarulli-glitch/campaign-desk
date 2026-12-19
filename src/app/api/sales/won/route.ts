import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { LOCATION_ID } from "@/lib/sales/model";
import { recordWon } from "@/lib/sales/store";
import { invalidateSalesCache } from "@/lib/sales/service";
export const runtime = "nodejs";
// GHL workflow: send a custom webhook at the moment of closing, before onboarding moves.
export async function POST(request: NextRequest) {
  const expected = process.env.GHL_SALES_WEBHOOK_SECRET;
  const supplied =
    request.headers.get("authorization")?.replace(/^Bearer /, "") || "";
  if (
    !expected ||
    Buffer.byteLength(expected) !== Buffer.byteLength(supplied) ||
    !timingSafeEqual(Buffer.from(expected), Buffer.from(supplied))
  )
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (Number(request.headers.get("content-length")) > 8192)
    return NextResponse.json({ error: "Payload too large" }, { status: 413 });
  let body;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const { locationId, id, owner, value, wonAt, contactId, contractMonths } =
    body || {};
  // Optional: the GHL "Contract Length" field in months. Blank sends are ignored.
  const months =
    contractMonths === undefined || contractMonths === null || contractMonths === ""
      ? null
      : Number(contractMonths);
  if (
    locationId !== LOCATION_ID ||
    typeof id !== "string" ||
    !id ||
    id.length > 100 ||
    typeof owner !== "string" ||
    !owner ||
    owner.length > 100 ||
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < 0 ||
    typeof wonAt !== "string" ||
    !Number.isFinite(Date.parse(wonAt)) ||
    Date.parse(wonAt) > Date.now() ||
    (contactId !== undefined &&
      (typeof contactId !== "string" || !contactId || contactId.length > 100)) ||
    (months !== null && !(Number.isFinite(months) && months > 0 && months <= 120))
  )
    return NextResponse.json({ error: "Invalid won event" }, { status: 400 });
  recordWon({
    id,
    owner,
    value,
    wonAt: new Date(wonAt).toISOString(),
    contactId,
    contractMonths: months,
  });
  invalidateSalesCache();
  return NextResponse.json({ ok: true });
}
