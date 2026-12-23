import { NextRequest, NextResponse } from "next/server";
import { validSalesShare } from "@/lib/sales/sharing";
import { dateRange } from "@/lib/sales/model";
import { salesDashboard, salesTaskQueue } from "@/lib/sales/service";
import {
  salesDemoDashboard,
  salesDemoEnabled,
  salesDemoTasks,
} from "@/lib/sales/demo";
import { celebrationWins } from "@/lib/sales/store";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = {
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
};
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ token: string; section?: string[] }> },
) {
  const { token, section = [] } = await params;
  if (
    !validSalesShare(token) ||
    section.length > 1 ||
    (section.length && !["tasks", "celebrations"].includes(section[0]))
  )
    return NextResponse.json(
      { error: "Link unavailable." },
      { status: 404, headers },
    );
  const q = request.nextUrl.searchParams;
  if (section[0] === "celebrations") {
    const now = new Date(),
      since = q.get("since");
    if (!since || !Number.isFinite(Date.parse(since)))
      return NextResponse.json(
        { cursor: now.toISOString(), wins: [] },
        { headers },
      );
    const wins = celebrationWins(new Date(since).toISOString(), now);
    return NextResponse.json(
      { cursor: wins.at(-1)?.recordedAt || since, wins },
      { headers },
    );
  }
  let range;
  try {
    range = dateRange(
      q.get("range") || "This Month",
      q.get("from"),
      q.get("to"),
    );
  } catch {
    return NextResponse.json(
      { error: "Invalid reporting period." },
      { status: 400, headers },
    );
  }
  try {
    // Shared viewers use the normal server cache, and cannot force upstream requests.
    // Local demo fixtures stay available for screenshots and never call GHL.
    return NextResponse.json(
      salesDemoEnabled()
        ? section[0] === "tasks"
          ? salesDemoTasks()
          : salesDemoDashboard(range)
        : section[0] === "tasks"
          ? await salesTaskQueue(false)
          : await salesDashboard(range, false),
      { headers },
    );
  } catch {
    return NextResponse.json(
      { error: "Sales data could not sync. Please try again." },
      { status: 503, headers },
    );
  }
}
