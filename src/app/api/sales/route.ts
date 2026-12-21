import { NextRequest, NextResponse } from "next/server";
import { can } from "@/lib/auth";
import { dateRange } from "@/lib/sales/model";
import { salesDemoDashboard, salesDemoEnabled } from "@/lib/sales/demo";
import { salesDashboard } from "@/lib/sales/service";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export async function GET(request: NextRequest) {
  if (!(await can("page.sales")))
    return NextResponse.json(
      { error: "Sales access required." },
      { status: 403 },
    );
  const q = request.nextUrl.searchParams;
  let range;
  try {
    range = dateRange(q.get("range") || "Today", q.get("from"), q.get("to"));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
  try {
    return NextResponse.json(
      salesDemoEnabled()
        ? salesDemoDashboard(range)
        : await salesDashboard(range, q.get("refresh") === "1"),
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch {
    return NextResponse.json(
      { error: "Sales sync failed. Check server configuration and try again." },
      { status: 503 },
    );
  }
}
