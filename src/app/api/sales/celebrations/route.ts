import { NextRequest, NextResponse } from "next/server";
import { can } from "@/lib/auth";
import { celebrationWins } from "@/lib/sales/store";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
// Every open Sales screen polls this. The first call returns only a cursor,
// so opening the page never replays wins that already happened.
export async function GET(request: NextRequest) {
  if (!(await can("page.sales")))
    return NextResponse.json(
      { error: "Sales access required." },
      { status: 403, headers },
    );
  const now = new Date();
  const since = request.nextUrl.searchParams.get("since");
  if (!since || !Number.isFinite(Date.parse(since)))
    return NextResponse.json({ cursor: now.toISOString(), wins: [] }, { headers });
  const wins = celebrationWins(new Date(since).toISOString(), now);
  return NextResponse.json(
    { cursor: wins.at(-1)?.recordedAt || since, wins },
    { headers },
  );
}
