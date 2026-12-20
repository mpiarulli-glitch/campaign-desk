import { NextRequest, NextResponse } from "next/server";
import { can } from "@/lib/auth";
import { salesDemoEnabled, salesDemoTasks } from "@/lib/sales/demo";
import { salesTaskQueue } from "@/lib/sales/service";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
export async function GET(request: NextRequest) {
  if (!(await can("page.sales")))
    return NextResponse.json(
      { error: "Sales access required." },
      { status: 403, headers },
    );
  try {
    return NextResponse.json(
      salesDemoEnabled()
        ? salesDemoTasks()
        : await salesTaskQueue(
            request.nextUrl.searchParams.get("refresh") === "1",
          ),
      { headers },
    );
  } catch {
    return NextResponse.json(
      {
        error:
          "Follow-up tasks could not sync. Check GHL contact access and try Refresh.",
      },
      { status: 503, headers },
    );
  }
}
