import { NextResponse } from "next/server";
import { loadDesignPreview } from "@/lib/client-desk";
import { requireLifecycle } from "../../../_guard";

type Params = { params: Promise<{ clientId: string; emailId: string }> };

function frameDocument(html: string): string {
  const trimmed = html.trim();
  if (/^<!doctype html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed)) return trimmed;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;background:#f4f6f8}</style></head><body>${trimmed}</body></html>`;
}

export async function GET(request: Request, { params }: Params) {
  const denied = await requireLifecycle();
  if (denied) return denied;
  const { clientId, emailId } = await params;
  const preview = loadDesignPreview(clientId, emailId);
  if (!preview) return NextResponse.json({ error: "No preview for that email." }, { status: 404 });
  if (new URL(request.url).searchParams.get("frame") === "1") {
    return new NextResponse(frameDocument(preview.html), {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=60",
      },
    });
  }
  return NextResponse.json(preview);
}
