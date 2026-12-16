"use client";

import { AutomationLink } from "./AutomationLink";
import { useRef, useState, type FormEvent } from "react";

export type ChecklistItem = {
  linkedTitle?: string;
  clientId?: string;
  id: string;
  title: string;
  dueDate: string | null;
  status: "open" | "done";
};

export function ChecklistBlock({
  items,
  today,
  accountName,
  empty,
  addLabel,
  placeholder,
  kind,
  clientId,
  onChanged,
}: {
  items: ChecklistItem[];
  today?: string;
  accountName?: string;
  empty: string;
  addLabel: string;
  placeholder: string;
  kind: "deliverable" | "automation";
  clientId: string;
  onChanged: () => void;
}) {
  const [linking, setLinking] = useState<ChecklistItem>();
  const dialog = useRef<HTMLDialogElement>(null);
  const [dueDate, setDueDate] = useState("");
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editingId, setEditingId] = useState("");
  const [editTitle, setEditTitle] = useState("");

  async function addItem(e: FormEvent) {
    e.preventDefault();
    const next = title.trim();
    if (!next) {
      setError("Add a name.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/lifecycle/hub/${clientId}/checklist`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, title: next, dueDate: dueDate || null }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error || "Could not add that.");
        return;
      }
      setTitle("");
      setAdding(false);
      dialog.current?.close();
      await onChanged();
    } catch {
      setError("Could not add that. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function update(item: ChecklistItem, patch: { status?: string; dueDate?: string | null; title?: string }) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/todos/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      if (!res.ok) throw new Error();
      await onChanged();
    } catch {
      setError("Could not save changes. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function saveTitle(item: ChecklistItem) {
    const next = editTitle.trim();
    setEditingId("");
    if (!next || next === item.title) return;
    await update(item, { title: next });
  }

  async function remove(item: ChecklistItem) {
    if (!window.confirm(`Remove “${item.title}” from this checklist?`)) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/todos/${item.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error();
      await onChanged();
    } catch {
      setError("Could not remove this item. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="lh-checklist">
      {linking && <AutomationLink item={linking} account={accountName}
        close={() => setLinking(undefined)} refresh={onChanged} />}
      {error && !dialog.current?.open && <p role="alert" className="lh-error">{error}</p>}
      {kind === "automation" && items.length > 0 && <p className="lh-card-note">Link a Basecamp to-do to sync its status, or check an unlinked flow manually once it’s live.</p>}
      {items.length === 0 && !adding ? (
        <p className="lh-card-note">{empty}</p>
      ) : (
        <ul className="lh-todos">
          {items.map((item) => (
            <li key={item.id} className={item.status === "done" ? "is-done" : ""}>
              <input
                type="checkbox"
                checked={item.status === "done"}
                disabled={busy || !!item.linkedTitle}
                onChange={() => void update(item, { status: item.status === "done" ? "open" : "done" })}
                aria-label={`Mark ${item.title} ${item.status === "done" ? "open" : kind === "automation" ? "live" : "done"}`}
              />
              {editingId === item.id ? (
                <input
                  className="lh-todo-edit"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  onBlur={() => void saveTitle(item)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      (e.target as HTMLInputElement).blur();
                    }
                    if (e.key === "Escape") setEditingId("");
                  }}
                  autoFocus
                  aria-label={`Edit ${item.title}`}
                />
              ) : (
                <button
                  type="button"
                  className="lh-todo-title"
                  onClick={() => {
                    setEditingId(item.id);
                    setEditTitle(item.title);
                  }}
                >
                  {item.title}
                </button>
              )}
              {kind === "automation" && (
                <button type="button" className="flow-trigger" disabled={busy}
                  title={item.linkedTitle || "Link a Basecamp to-do"}
                  aria-label={`${item.linkedTitle ? "Manage Basecamp link" : "Link Basecamp to-do"} for ${item.title}`}
                  onClick={() => setLinking(item)}>
                  {item.linkedTitle ? "Linked ✓" : "Link to-do"}
                </button>
              )}
              {kind === "automation" && (
                <label className="flow-date">
                  <span>{item.status === "done" ? (item.linkedTitle ? "Completed" : "Live") : !item.dueDate ? "No due date"
                    : today && item.dueDate < today ? "Overdue" : item.dueDate === today ? "Due today" : "Due"}</span>
                  {item.status !== "done" && (
                    <input type="date" aria-label={`Due date for ${item.title}`} disabled={busy}
                      key={item.dueDate || "none"} defaultValue={item.dueDate || ""}
                      onBlur={e => {
                        const date = e.currentTarget.value || null;
                        if (date !== item.dueDate) void update(item, { dueDate: date });
                      }} />
                  )}
                </label>
              )}
              <button
                disabled={busy}
                type="button"
                className="lh-todo-remove"
                onClick={() => void remove(item)}
                aria-label={`Remove ${item.title}`}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}

      {kind === "automation" ? (
        <>
          <button type="button" className="flow-trigger" onClick={() => {
            setError("");
            dialog.current?.showModal();
          }}>+ Add flow</button>
          <dialog ref={dialog} className="flow-dialog" aria-label="Add automation"
            onCancel={event => { if (busy) event.preventDefault(); }}
            onClose={() => { setTitle(""); setDueDate(""); setError(""); }}>
            <form onSubmit={e => void addItem(e)}>
              <header>
                <h3>Add flow</h3>
                {accountName && <p>{accountName}</p>}
              </header>
              <label>Flow name
                <textarea autoFocus required rows={title.includes("\n") ? 3 : 1}
                  placeholder="Enter a name or choose below" value={title}
                  onChange={event => setTitle(event.target.value)} />
              </label>
              <div className="flow-picks">
                {["Welcome flow", "Abandoned cart", "Post-purchase", "Win-back"].map(name => (
                  <button key={name} type="button" aria-pressed={title === name}
                    onClick={() => setTitle(name)}>{name}</button>
                ))}
              </div>
              <label>Due date
                <input type="date" value={dueDate} onChange={event => setDueDate(event.target.value)} />
              </label>
              {error && <p role="alert" className="lh-error">{error}</p>}
              <footer>
                <button type="button" disabled={busy} onClick={() => dialog.current?.close()}>Cancel</button>
                <button type="submit" disabled={busy || !title.trim()}>
                  {busy ? "Saving…" : title.trim().includes("\n") ? "Add flows" : "Add flow"}
                </button>
              </footer>
            </form>
          </dialog>
        </>
      ) : adding ? (
        <form className="lh-checklist-form" onSubmit={(e) => void addItem(e)}>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={placeholder}
              aria-label={addLabel}
              autoFocus
            />
          <div className="lh-actions">
            <button type="submit" className="btn btn-sm" disabled={busy}>
              {busy ? "Adding…" : "Add"}
            </button>
            <button
              type="button"
              className="lh-link"
              onClick={() => {
                setAdding(false);
                setTitle("");
                setError("");
              }}
            >
              Cancel
            </button>
          </div>

        </form>
      ) : (
        <button type="button" className="lh-link lh-checklist-add" onClick={() => setAdding(true)}>
          {addLabel}
        </button>
      )}
    </div>
  );
}
