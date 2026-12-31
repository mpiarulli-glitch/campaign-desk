import { NextRequest, NextResponse } from "next/server";
import { can } from "@/lib/auth";
import { clipVoiceLine } from "@/lib/sales/jarvis-voice";
import { speakJarvisLine } from "@/lib/sales/jarvis-speak";
import { validSalesShare } from "@/lib/sales/sharing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => ({}))) as {
    text?: unknown;
    shareToken?: unknown;
  };
  const shareToken = typeof body.shareToken === "string" ? body.shareToken : "";
  const allowed = shareToken ? validSalesShare(shareToken) : await can("page.sales");
  if (!allowed) {
    return NextResponse.json({ error: "Sales access required." }, { status: 403 });
  }
  const text = typeof body.text === "string" ? clipVoiceLine(body.text) : "";
  if (!text) {
    return NextResponse.json({ error: "Nothing to say." }, { status: 400 });
  }
  try {
    const spoken = await speakJarvisLine(text);
    return new NextResponse(new Uint8Array(spoken.bytes), {
      headers: {
        "Content-Type": spoken.contentType,
        "Cache-Control": "private, no-store",
        "X-Jarvis-Voice": spoken.voice,
      },
    });
  } catch {
    return NextResponse.json(
      { error: "JARVIS voice is unavailable on this server." },
      { status: 503 },
    );
  }
}
