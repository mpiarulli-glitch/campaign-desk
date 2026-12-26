import { NextResponse } from "next/server";
import { can, getSession, sessionCampaignKind } from "@/lib/auth";
import { reviewQueue } from "@/lib/review-queue";
export const dynamic = "force-dynamic";
export async function GET() {
  if (!(await can("page.campaigns")))
    return NextResponse.json(
      { error: "Campaign access required." },
      { status: 403 },
    );
  const session = await getSession();
  return NextResponse.json(
    {
      viewer: session?.person || "michael",
      items: reviewQueue(session, await sessionCampaignKind()),
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
