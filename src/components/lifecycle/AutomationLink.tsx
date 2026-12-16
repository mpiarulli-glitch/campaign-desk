"use client";

import { useEffect, useRef, useState } from "react";
import type { ChecklistItem } from "./ChecklistBlock";

type Choice = { id: string; title: string; list: string; done: boolean };

async function request(action: string, id: string, todoId?: string) {
  const res = await fetch("/api/lifecycle/hub/automation-links", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, id, todoId }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || "Could not reach Basecamp.");
  return data;
}

export function AutomationLink({
  item,
  account,
  close,
  refresh,
}: {
  item: ChecklistItem;
  account?: string;
  close: () => void;
  refresh: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [options, setOptions] = useState<Choice[] | null>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Choice>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    let stopped = false;
    request("options", item.id)
      .then((data) => {
        if (!stopped) setOptions(data.todos);
      })
      .catch((err) => {
        if (!stopped) setError(err.message);
      });
    return () => {
      stopped = true;
      dialog.close();
    };
  }, [item.id]);

  async function save(action: "link" | "unlink") {
    setBusy(true);
    setError("");
    try {
      await request(action, item.id, selected?.id);
      await refresh();
      close();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save link.");
      setBusy(false);
    }
  }
  const visible = options?.filter((t) =>
    t.title.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <dialog
      ref={ref}
      className="flow-dialog flow-link"
      aria-label="Link Basecamp to-do"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (selected && !busy) void save("link");
        }}
      >
        <header>
          <h3>{item.title}</h3>
          <p>{account} · Basecamp Email / SMS</p>
          {item.linkedTitle && <p>Linked to “{item.linkedTitle}”</p>}
        </header>
        <label>
          Choose the to-do that confirms this flow is live
          <input
            type="search"
            placeholder="Find a to-do"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelected(undefined);
            }}
          />
        </label>
        {!options && !error && <p role="status">Loading to-dos…</p>}
        {visible?.length === 0 && (
          <p>
            No matching to-dos. Check the account’s Email/SMS list in Basecamp.
          </p>
        )}
        {!!visible?.length && (
          <div className="flow-options">
            {visible.map((t) => (
              <button
                type="button"
                key={t.id}
                disabled={busy}
                aria-pressed={selected?.id === t.id}
                onClick={() => setSelected(t)}
              >
                {t.title}
                <small>
                  {t.done ? "Completed" : "Open"} · {t.list} · #{t.id}
                </small>
              </button>
            ))}
          </div>
        )}
        <p>
          {selected
            ? selected.done
              ? "This will mark the flow complete."
              : "This will mark the flow open."
            : "Completion and reopening sync from Basecamp."}{" "}
          Unlinking keeps the current status.
        </p>
        {error && (
          <p role="alert" className="lh-error">
            {error}
          </p>
        )}
        <footer>
          {item.linkedTitle && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void save("unlink")}
            >
              Unlink
            </button>
          )}
          <button type="button" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button type="submit" disabled={!selected || busy}>
            {busy ? "Saving…" : "Link to-do"}
          </button>
        </footer>
      </form>
    </dialog>
  );
}
