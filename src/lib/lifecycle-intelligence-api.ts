import { NextResponse } from "next/server";
import { can, getSession } from "./auth";
import {
  assignedCampaignViewer,
  assignedClientIds,
} from "./campaign-account-scope";
import {
  IntelligenceError,
  knowledgeBotActor,
  type IntelligenceActor,
} from "./lifecycle-intelligence";
import { clientKey } from "./rate-limit";
const hits = new Map<string, { count: number; until: number }>();
export async function intelligenceActor(
  request: Request,
  botOnly = false,
): Promise<IntelligenceActor> {
  if (botOnly || request.headers.has("authorization")) {
    const key = clientKey(request),
      now = Date.now();
    if (hits.size > 10000)
      for (const [k, v] of hits) if (v.until < now) hits.delete(k);
    const bucket = hits.get(key);
    if (bucket && bucket.until > now) {
      if (++bucket.count > 120)
        throw new IntelligenceError(
          "Too many requests. Retry in one minute.",
          429,
        );
    } else hits.set(key, { count: 1, until: now + 60000 });
    const actor = knowledgeBotActor(request.headers.get("authorization"));
    if (!actor)
      throw new IntelligenceError(
        "A valid knowledge bot key is required.",
        401,
      );
    return actor;
  }
  if (!(await can("page.lifecycle")))
    throw new IntelligenceError("Department access required.", 403);
  const session = await getSession();
  if (!session) throw new IntelligenceError("Sign in required.", 401);
  const restricted = assignedCampaignViewer(session);
  return {
    id: session.person || "michael",
    bot: false,
    global: !restricted,
    clients: restricted ? [...assignedClientIds(restricted)] : null,
    write: true,
    owner:
      session.role === "admin" && !session.person && !session.impersonating,
  };
}
export async function intelligenceBody(request: Request) {
  // Stream-limit the body even when Content-Length is missing or inaccurate.
  const reader = request.body?.getReader();
  if (!reader) throw new IntelligenceError("JSON body required.");
  let size = 0;
  const chunks: Uint8Array[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 100000) {
      await reader.cancel();
      throw new IntelligenceError("Request exceeds 100 KB.", 413);
    }
    chunks.push(value);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw Error();
    return value as Record<string, unknown>;
  } catch {
    throw new IntelligenceError("Provide a JSON object.");
  }
}
export function intelligenceResponse(value: unknown, status = 200) {
  return NextResponse.json(value, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}
export function intelligenceFailure(error: unknown) {
  return intelligenceResponse(
    {
      error:
        error instanceof IntelligenceError
          ? error.message
          : "Unable to complete this request.",
    },
    error instanceof IntelligenceError ? error.status : 500,
  );
}
