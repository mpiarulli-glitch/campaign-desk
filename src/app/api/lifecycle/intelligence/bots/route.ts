import {
  intelligenceActor,
  intelligenceBody,
  intelligenceFailure,
  intelligenceResponse,
} from "@/lib/lifecycle-intelligence-api";
import {
  createKnowledgeBot,
  listKnowledgeBots,
  revokeKnowledgeBot,
} from "@/lib/lifecycle-intelligence";
export async function GET(request: Request) {
  try {
    return intelligenceResponse({
      bots: listKnowledgeBots(await intelligenceActor(request)),
    });
  } catch (e) {
    return intelligenceFailure(e);
  }
}
export async function POST(request: Request) {
  try {
    return intelligenceResponse(
      createKnowledgeBot(
        await intelligenceActor(request),
        await intelligenceBody(request),
      ),
      201,
    );
  } catch (e) {
    return intelligenceFailure(e);
  }
}
export async function DELETE(request: Request) {
  try {
    const actor = await intelligenceActor(request);
    revokeKnowledgeBot(
      actor,
      new URL(request.url).searchParams.get("id") || "",
    );
    return intelligenceResponse({ ok: true });
  } catch (e) {
    return intelligenceFailure(e);
  }
}
