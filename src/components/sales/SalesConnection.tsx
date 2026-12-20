"use client";
import { FormEvent, useEffect, useState } from "react";
type Connection = {
  configured: boolean;
  source: string | null;
  updatedAt: string | null;
  canManage: boolean;
};
export function SalesConnection({ onConnected }: { onConnected: () => void }) {
  const [connection, setConnection] = useState<Connection | null>(null);
  const [open, setOpen] = useState(false),
    [apiKey, setApiKey] = useState(""),
    [saving, setSaving] = useState(false),
    [error, setError] = useState(""),
    [success, setSuccess] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/sales/connection", {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (r) => {
        if (!r.ok) throw new Error("Unable to read connection status.");
        setConnection(await r.json());
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, []);
  async function connect(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    setSuccess("");
    try {
      const r = await fetch("/api/sales/connection", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey }),
      });
      const body = await r.json();
      if (!r.ok) throw new Error(body.error || "Unable to connect GHL.");
      setConnection(body);
      setApiKey("");
      setOpen(false);
      setSuccess("GHL connection saved. Refreshing live data…");
      onConnected();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to connect GHL.");
    } finally {
      setSaving(false);
    }
  }
  return (
    <section className="sales-connection" aria-label="GoHighLevel connection">
      <div>
        <strong>GoHighLevel</strong>
        <span className={connection?.configured ? "connected" : ""}>
          {connection
            ? connection.configured
              ? "Connected"
              : "Not connected"
            : "Checking connection…"}
        </span>
        <p>
          {connection?.configured
            ? "MEG sub-account · Key stored securely on the server"
            : connection?.canManage
              ? "Connect your MEG sub-account to bring live sales data into this dashboard."
              : "Ask the account owner to connect the MEG sub-account."}
        </p>
      </div>
      {connection?.canManage && (
        <button
          onClick={() => {
            setOpen(!open);
            setError("");
          }}
        >
          {open
            ? "Cancel"
            : connection.configured
              ? "Update API key"
              : "Connect GHL"}
        </button>
      )}
      {open && (
        <form onSubmit={connect}>
          <label htmlFor="sales-api-key">Private Integration Token</label>
          <div>
            <input
              id="sales-api-key"
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="Paste your GHL API key"
              required
              minLength={20}
              maxLength={4096}
            />
            <button disabled={saving || !apiKey.trim()} type="submit">
              {saving ? "Verifying…" : "Save & connect"}
            </button>
          </div>
          <p>
            Create the token in the MEG sub-account’s Settings → Private
            Integrations. The key is encrypted on the server and never shown
            again.
          </p>
          <details>
            <summary>Required read permissions</summary>
            <p>
              locations.readonly, users.readonly, opportunities.readonly,
              contacts.readonly, calendars/events.readonly,
              conversations.readonly, conversations/message.readonly.
              Optional for document-level Agreements Sent:
              documents_contracts/list.readonly. Without that scope, Sales
              falls back to Agreement Sent / Contract Sent / Proposal Sent
              pipeline stages.
            </p>
          </details>
        </form>
      )}
      {error && (
        <p className="sales-connection-error" role="alert">
          {error}
        </p>
      )}
      {success && (
        <p className="sales-connection-success" role="status">
          {success}
        </p>
      )}
    </section>
  );
}
