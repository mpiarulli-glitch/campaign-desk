import {
  intelligenceActor,
  intelligenceBody,
  intelligenceFailure,
  intelligenceResponse,
} from "@/lib/lifecycle-intelligence-api";
import {
  assignIndustry,
  createIndustry,
  intelligenceClients,
  intelligenceIndustries,
} from "@/lib/lifecycle-intelligence";
export async function GET(request: Request) {
  try {
    const actor = await intelligenceActor(request);
    return intelligenceResponse({
      industries: intelligenceIndustries(actor),
      clients: intelligenceClients(actor),
    });
  } catch (e) {
    return intelligenceFailure(e);
  }
}
export async function POST(request: Request) {
  try {
    const actor = await intelligenceActor(request),
      body = await intelligenceBody(request);
    return intelligenceResponse(
      { industry: createIndustry(actor, body.name) },
      201,
    );
  } catch (e) {
    return intelligenceFailure(e);
  }
}
export async function PATCH(request: Request) {
  try {
    const actor = await intelligenceActor(request),
      body = await intelligenceBody(request);
    assignIndustry(actor, body.clientId, body.industryId);
    return intelligenceResponse({ ok: true });
  } catch (e) {
    return intelligenceFailure(e);
  }
}
