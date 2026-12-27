import {
  intelligenceActor,
  intelligenceBody,
  intelligenceFailure,
  intelligenceResponse,
} from "@/lib/lifecycle-intelligence-api";
import { listKnowledge, saveKnowledge } from "@/lib/lifecycle-intelligence";
export async function GET(request: Request) {
  try {
    const actor = await intelligenceActor(request);
    const p = new URL(request.url).searchParams;
    return intelligenceResponse({
      records: listKnowledge(actor, Object.fromEntries(p)),
      permissions: {
        global: actor.global,
        write: actor.write,
        owner: !!actor.owner,
      },
    });
  } catch (e) {
    return intelligenceFailure(e);
  }
}
export async function POST(request: Request) {
  try {
    return intelligenceResponse(
      {
        record: saveKnowledge(
          await intelligenceActor(request),
          await intelligenceBody(request),
        ),
      },
      201,
    );
  } catch (e) {
    return intelligenceFailure(e);
  }
}
