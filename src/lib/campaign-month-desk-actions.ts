// Manual check-offs for the Campaigns "Clients" view.
//
// Nothing here adds a table. "Mark done" writes the same stand-in campaign the
// Lifecycle hub's "Log off-app send" writes, so every tracker that counts
// campaigns sees it. Undo archives that stand-in (never deletes it). Extras are
// the Lifecycle hub's existing deliverable and automation checklist todos.

import { todayYmd } from "./cadence";
import { getDb, nowIso } from "./db";
import {
  LIFECYCLE_AUTOMATION_SOURCE,
  LIFECYCLE_DELIVERABLE_SOURCE,
  type HubChecklistKind,
} from "./email-launch";
import { addHubChecklistItem, logHubCampaign } from "./lifecycle-hub";
import { actorLabel } from "./people";
import { getRevClient } from "./revenue";
import { getTodo, listTodos, updateTodo } from "./todos";

export type DeskExtra = {
  id: string;
  title: string;
  kind: HubChecklistKind;
  done: boolean;
  completedAt: string | null;
  createdAt: string;
};

const EXTRA_SOURCES = new Map<string, HubChecklistKind>([
  [LIFECYCLE_DELIVERABLE_SOURCE, "deliverable"],
  [LIFECYCLE_AUTOMATION_SOURCE, "automation"],
]);

export const DEFAULT_MARKED_TITLE = "Email sent outside the app";

/** `actor` is a sessionActor tag (slug, maybe with an impersonation marker). */
function who(actor: string | null | undefined): string {
  return actorLabel((actor || "").trim()) || "the team";
}

function prettyDay(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  if (!y || !m || !d) return ymd;
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/** Counts one email toward this month for a client. */
export function markDeskEmailDone(
  clientId: string,
  title: string,
  person: string | null | undefined
): { ok: true } | { ok: false; error: string } {
  if (!getRevClient(clientId)) return { ok: false, error: "Unknown client." };
  const today = todayYmd();
  const name = title.trim().slice(0, 200) || DEFAULT_MARKED_TITLE;
  return logHubCampaign(clientId, {
    title: name,
    sentOn: today,
    status: "sent",
    note: `Marked done by ${who(person)} on ${prettyDay(today)}.`,
  });
}

/**
 * Takes back a hand-marked email. Only rows that were marked by hand for this
 * client can be undone, and they are archived so nothing is lost.
 */
export function undoDeskEmailDone(
  clientId: string,
  campaignId: string
): { ok: true } | { ok: false; error: string } {
  const ts = nowIso();
  const result = getDb()
    .prepare(
      `UPDATE campaigns
          SET archived_at = ?, updated_at = ?
        WHERE id = ? AND client_id = ? AND logged_off_app = 1 AND archived_at IS NULL`
    )
    .run(ts, ts, campaignId, clientId);
  if (result.changes === 0) {
    return { ok: false, error: "Only an email marked done by hand can be undone." };
  }
  return { ok: true };
}

/** The client's extra deliverables and automations, open first. */
export function listDeskExtras(clientId: string): DeskExtra[] {
  return listTodos({ clientId })
    .filter((todo) => EXTRA_SOURCES.has(todo.source))
    .map((todo) => ({
      id: todo.id,
      title: todo.title,
      kind: EXTRA_SOURCES.get(todo.source)!,
      done: todo.status === "done",
      completedAt: todo.completed_at || null,
      createdAt: todo.created_at,
    }))
    .sort((a, b) => {
      if (a.done !== b.done) return a.done ? 1 : -1;
      if (a.kind !== b.kind) return a.kind === "deliverable" ? -1 : 1;
      return a.createdAt.localeCompare(b.createdAt);
    });
}

export function addDeskExtra(
  clientId: string,
  kind: HubChecklistKind,
  title: string,
  person: string | null | undefined
): { ok: true } | { ok: false; error: string } {
  const slug = (person || "").split(":")[0].trim();
  const result = addHubChecklistItem(clientId, kind, title, slug || "michael");
  return result.ok ? { ok: true } : result;
}

/** Checks or unchecks one extra. Only touches this client's checklist todos. */
export function setDeskExtraDone(
  clientId: string,
  todoId: string,
  done: boolean
): { ok: true } | { ok: false; error: string } {
  const todo = getTodo(todoId);
  if (!todo || todo.client_id !== clientId || !EXTRA_SOURCES.has(todo.source)) {
    return { ok: false, error: "That item is not on this client's checklist." };
  }
  updateTodo(todoId, { status: done ? "done" : "open" });
  return { ok: true };
}
