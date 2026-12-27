import {
  intelligenceActor,
  intelligenceBody,
  intelligenceFailure,
  intelligenceResponse,
} from "@/lib/lifecycle-intelligence-api";
import { listKnowledge, saveKnowledge } from "@/lib/lifecycle-intelligence";
export async function GET(request: Request) {
  try {
    const actor = await intelligenceActor(request, true);
    return intelligenceResponse({
      records: listKnowledge(
        actor,
        Object.fromEntries(new URL(request.url).searchParams),
      ),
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
          await intelligenceActor(request, true),
          await intelligenceBody(request),
        ),
      },
      201,
    );
  } catch (e) {
    return intelligenceFailure(e);
  }
}
