"use client";
import { useState, useEffect } from "react";
type State = { available: boolean; due: string | null };
async function update(id: string, enable?: boolean): Promise<State> {
  const res = await fetch(
    "/api/campaigns/" + encodeURIComponent(id) + "/basecamp-followup",
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(enable === undefined ? { check: true } : { enable }),
    },
  );
  if (!res.ok) throw Error();
  return res.json();
}
export function Reminder({ id }: { id: string }) {
  const [state, set] = useState<State | null>(null),
    [busy, wait] = useState(false),
    [error, warn] = useState("");
  useEffect(() => {
    let active = true;
    update(id)
      .then((s) => {
        if (active) set(s);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [id]);
  if (!state) return null;
  if (!state.available)
    return (
      <small>
        Automatic reminders need a saved Basecamp contact and a pending review
        with no new feedback.
      </small>
    );
  return (
    <div>
      <button
        type="button"
        className="btn btn-secondary btn-sm"
        disabled={busy}
        onClick={async () => {
          if (
            !state.due &&
            !confirm(
              "Post one reminder on this client’s Basecamp card in 48 hours if the review stays unchanged and unanswered?",
            )
          )
            return;
          wait(true);
          warn("");
          try {
            set(await update(id, !state.due));
          } catch {
            warn("Could not update reminder. Reload and try again.");
          } finally {
            wait(false);
          }
        }}
      >
        {state.due ? "Cancel reminder" : "Remind client in 48h"}
      </button>
      {state.due && (
        <small> Basecamp · {new Date(state.due).toLocaleString()}</small>
      )}
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
