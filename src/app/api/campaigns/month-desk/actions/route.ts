import { NextResponse } from "next/server";
import { sessionActor } from "@/lib/auth";
import { canMarkDeskDone } from "@/lib/campaign-month-desk-access";
import {
  addDeskExtra,
  markDeskEmailDone,
  setDeskExtraDone,
  undoDeskEmailDone,
} from "@/lib/campaign-month-desk-actions";
import { getRevClient } from "@/lib/revenue";

// One endpoint for the Clients view check-offs:
//   mark_email   { clientId, title? }        counts one email toward this month
//   undo_email   { clientId, campaignId }    archives a hand-marked email
//   add_extra    { clientId, kind, title }   adds a deliverable or automation
//   toggle_extra { clientId, todoId, done }  checks or unchecks an extra
export async function POST(request: Request) {
  if (!(await canMarkDeskDone())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const body = await request.json().catch(() => ({}));
  const clientId = typeof body.clientId === "string" ? body.clientId : "";
  if (!clientId || !getRevClient(clientId)) {
    return NextResponse.json({ error: "Unknown client." }, { status: 404 });
  }
  const actor = await sessionActor();

  let result: { ok: true } | { ok: false; error: string };
  switch (body.action) {
    case "mark_email":
      result = markDeskEmailDone(
        clientId,
        typeof body.title === "string" ? body.title : "",
        actor
      );
      break;
    case "undo_email":
      result = undoDeskEmailDone(
        clientId,
        typeof body.campaignId === "string" ? body.campaignId : ""
      );
      break;
    case "add_extra": {
      const kind = body.kind === "automation" ? "automation" : "deliverable";
      result = addDeskExtra(
        clientId,
        kind,
        typeof body.title === "string" ? body.title : "",
        actor
      );
      break;
    }
    case "toggle_extra":
      result = setDeskExtraDone(
        clientId,
        typeof body.todoId === "string" ? body.todoId : "",
        body.done === true
      );
      break;
    default:
      return NextResponse.json({ error: "Unknown action." }, { status: 400 });
  }

  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
