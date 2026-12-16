"use client";
import { useRef, useState } from "react";
import type { Plan } from "@/lib/automation-provision";
import type { ChecklistItem } from "./ChecklistBlock";

type Group = { account: string; ids: string[]; plan: Plan[]; error?: string };
export function AutomationBatch({
  clients,
  refresh,
}: {
  clients: { name: string; automations?: ChecklistItem[] }[];
  refresh: () => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [groups, setGroups] = useState<Group[]>([]);
  const [busy, setBusy] = useState("");
  const [applied, setApplied] = useState(false);
  const [skip, setSkip] = useState<string[]>([]);
  const pending = clients.flatMap((c) => {
    const sets = new Map<string, string[]>();
    for (const item of c.automations || []) {
      if (item.status !== "open" || item.linkedTitle) continue;
      const key = item.clientId || c.name;
      sets.set(key, [...(sets.get(key) || []), item.id]);
    }
    return [...sets.values()].map(ids => ({ account: c.name, ids, plan: [] }));
  });
  const selected = groups
    .flatMap((g) => g.plan)
    .filter((p) => p.action !== "review" && !skip.includes(p.id));
  async function run(apply: boolean) {
    if (busy) return;
    if (!apply) {
      setGroups([]);
      setSkip([]);
      setApplied(false);
      dialog.current?.showModal();
    }
    const rows: Group[] = [];
    for (const group of apply ? groups : pending) {
      const plan = selected.filter((p) => group.ids.includes(p.id));
      if (apply && !plan.length) {
        rows.push(group);
        continue;
      }
      setBusy((apply ? "Syncing " : "Checking ") + group.account + "…");
      try {
        const res = await fetch("/api/lifecycle/hub/automation-links", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: apply ? "apply" : "preview",
            ids: apply ? plan.map((p) => p.id) : group.ids,
            plan,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error);
        const untouched = apply
          ? group.plan.filter((p) => !plan.includes(p))
          : [];
        rows.push({ ...group, plan: [...data.plan, ...untouched] });
      } catch (err) {
        rows.push({
          ...group,
          plan: [],
          error:
            err instanceof Error
              ? err.message
              : "Unable to check this account.",
        });
      }
      setGroups([...rows]);
    }
    if (apply) {
      setApplied(true);
      await refresh();
    }
    setBusy("");
  }
  return (
    <>
      {!!pending.length && (
        <button
          type="button"
          className="flow-trigger"
          onClick={() => void run(false)}
        >
          Sync open flows with Basecamp
        </button>
      )}
      <dialog
        className="flow-dialog flow-link"
        ref={dialog}
        aria-label="Sync open flows"
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!applied && selected.length) void run(true);
          }}
        >
          <header>
            <h3>Basecamp to-dos</h3>
            <p>All accounts · Open flows only</p>
          </header>
          <p>
            {applied
              ? "Results by account"
              : "Exact open matches will be linked. New to-dos go to each account’s Email/SMS list, unassigned, with the flow’s due date."}
          </p>
          <div className="flow-options batch-plan">
            {groups.map((g) => (
              <section key={g.ids[0]}>
                <strong>{g.account}</strong>
                {g.error && <p role="alert">{g.error}</p>}
                {g.plan.map((p) => (
                  <label key={p.id}>
                    {!applied && p.action !== "review" && (
                      <input
                        type="checkbox"
                        disabled={!!busy}
                        checked={!skip.includes(p.id)}
                        onChange={(e) =>
                          setSkip(
                            e.target.checked
                              ? skip.filter((id) => id !== p.id)
                              : [...skip, p.id],
                          )
                        }
                      />
                    )}
                    <span>
                      {p.title}
                      <small>
                        {p.action === "review"
                          ? "Review · " + p.detail
                          : applied
                            ? skip.includes(p.id)
                              ? "Skipped"
                              : p.detail
                            : (p.action === "create" ? "Create" : "Link") +
                              " · " +
                              p.detail}
                      </small>
                    </span>
                  </label>
                ))}
              </section>
            ))}
          </div>
          {busy && <p role="status">{busy}</p>}
          <footer>
            <button
              type="button"
              disabled={!!busy}
              onClick={() => dialog.current?.close()}
            >
              {applied ? "Close" : "Cancel"}
            </button>
            {!applied && (
              <button type="submit" disabled={!!busy || !selected.length}>
                Create {selected.filter((p) => p.action === "create").length} ·
                Link {selected.filter((p) => p.action === "link").length}
              </button>
            )}
          </footer>
        </form>
      </dialog>
    </>
  );
}
