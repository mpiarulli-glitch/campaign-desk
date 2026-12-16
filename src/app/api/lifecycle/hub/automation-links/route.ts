import { provisionFlows } from "@/lib/automation-provision";
import { can, getSession } from "@/lib/auth";
import { emailAutomationChoices } from "@/lib/basecamp";
import {
  automationAccount,
  linkAutomation,
  syncAutomations,
  unlinkAutomation,
} from "@/lib/automation-links";

function error(message: string, status = 400) {
  return Response.json({ error: message }, { status });
}

export async function POST(request: Request) {
  if (!(await can("page.lifecycle"))) return error("Unauthorized", 403);
  const body = await request.json().catch(() => null);
  if (body?.action === "sync") return Response.json(await syncAutomations());
  if (body?.action === "preview" || body?.action === "apply") {
    const session = await getSession();
    if (session?.role !== "admin" || session.impersonating)
      return error("Ask a campaign admin to set up Basecamp tasks.", 403);
    if (
      !Array.isArray(body.ids) ||
      !body.ids.length ||
      body.ids.length > 100 ||
      !body.ids.every((id: unknown) => typeof id === "string") ||
      (body.action === "apply" && !Array.isArray(body.plan))
    )
      return error("Choose open flows.");
    try {
      return Response.json({
        plan: await provisionFlows(
          body.ids,
          body.action === "apply" ? body.plan : undefined,
        ),
      });
    } catch {
      return error(
        "Could not verify this account’s Email/SMS list. Check the project connection and try again.",
        409,
      );
    }
  }
  if (typeof body?.id !== "string") return error("Choose a flow.");
  const flow = automationAccount(body.id);
  if (!flow) return error("Flow not found.", 404);
  if (body.action === "unlink") {
    unlinkAutomation(body.id);
    return Response.json({ ok: true });
  }
  if (!flow.project)
    return error("Connect this account to a Basecamp project first.");
  const { lists, todos } = await emailAutomationChoices(flow.project);
  if (!lists.length)
    return error(
      "No accessible Email/SMS list found. Check this account’s Basecamp project and connection.",
    );
  if (body.action === "options") return Response.json({ todos });
  if (body.action !== "link") return error("Unknown action.");
  const item = todos.find((t) => t.id === body.todoId);
  if (!item || !linkAutomation(body.id, flow.project, item)) {
    return error(
      "This to-do is no longer available. Reopen the list to refresh.",
      409,
    );
  }
  return Response.json({ ok: true });
}
