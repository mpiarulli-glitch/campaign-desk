import {
  intelligenceActor,
  intelligenceBody,
  intelligenceFailure,
  intelligenceResponse,
} from "@/lib/lifecycle-intelligence-api";
import {
  getKnowledge,
  knowledgeHistory,
  saveKnowledge,
} from "@/lib/lifecycle-intelligence";
type Context = { params: Promise<{ id: string }> };
export async function GET(request: Request, context: Context) {
  try {
    const actor = await intelligenceActor(request);
    const { id } = await context.params;
    return intelligenceResponse({
      record: getKnowledge(actor, id),
      history: knowledgeHistory(actor, id),
    });
  } catch (e) {
    return intelligenceFailure(e);
  }
}
export async function PATCH(request: Request, context: Context) {
  try {
    const actor = await intelligenceActor(request);
    return intelligenceResponse({
      record: saveKnowledge(
        actor,
        await intelligenceBody(request),
        (await context.params).id,
      ),
    });
  } catch (e) {
    return intelligenceFailure(e);
  }
}
