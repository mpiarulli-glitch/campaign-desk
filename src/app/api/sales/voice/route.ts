import { spawn } from "node:child_process";
import { NextRequest, NextResponse } from "next/server";
import { can } from "@/lib/auth";
import { clipVoiceLine } from "@/lib/sales/jarvis-voice";
import { validSalesShare } from "@/lib/sales/sharing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function speakWav(text: string) {
  return new Promise<Buffer>((resolve, reject) => {
    const child = spawn(
      "espeak-ng",
      ["-v", "en-gb", "-s", "148", "-p", "38", "--stdout", text],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    const chunks: Buffer[] = [];
    child.stdout.on("data", (chunk) => chunks.push(chunk as Buffer));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(Buffer.concat(chunks));
      else reject(new Error("JARVIS voice failed."));
    });
  });
}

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
    const wav = await speakWav(text);
    return new NextResponse(new Uint8Array(wav), {
      headers: {
        "Content-Type": "audio/wav",
        "Cache-Control": "private, no-store",
      },
    });
  } catch {
    return NextResponse.json(
      { error: "JARVIS voice is unavailable on this server." },
      { status: 503 },
    );
  }
}
