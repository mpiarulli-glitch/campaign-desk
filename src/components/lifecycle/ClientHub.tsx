"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { operatorStatusLabel } from "@/lib/campaign-status";
import {
  EMAIL_PLATFORMS,
  emailPlatformLabel,
  paceCounts,
  previewLaunchTodos,
  type EmailPlatform,
  type PaceStatus,
} from "@/lib/email-launch";
import { hasOwnerToolsAccess } from "@/lib/people";
import { matchesOwnerFilter } from "@/lib/email-owner";
import { OwnerChip, OwnerFilter } from "@/components/EmailOwner";
import { currentPeriod, shiftPeriod } from "@/lib/period";
import { AccountPlaybookPanels } from "./AccountPlaybookPanels";
import { ChannelAnalyticsPanel } from "./ChannelAnalyticsPanel";
import { ClientIntegrationsPanel } from "./ClientIntegrationsPanel";
import { ChecklistBlock } from "./ChecklistBlock";
import { ClientWorkflowsPanel } from "./ClientWorkflowsPanel";
import { HubFoldCard } from "./HubFoldCard";

type HubWorkKind = "campaign" | "automation";

type HubSend = {
  id: string;
  title: string;
  date: string;
  time: string;
  status: string;
  assetType: string;
  kind: HubWorkKind;
};

type HubCampaign = {
  id: string;
  title: string;
  status: string;
  approvedChannel: string | null;
  updatedAt: string;
  kind?: HubWorkKind;
  delivered?: boolean;
  countsOnPeriod?: boolean;
};

type HubActivity = {
  id: string;
  source: "calendar" | "campaign";
  kind: HubWorkKind;
  title: string;
  date: string | null;
  status: string;
  countsTowardQuota: boolean;
  delivered?: boolean;
  href: string | null;
};

type HubLaunchTodo = {
  id: string;
  title: string;
  dueDate: string | null;
  status: "open" | "done";
};

type HubClient = {
  id: string;
  name: string;
  quota: number;
  delivered: number;
  remaining: number;
  pace: PaceStatus;
  paceLabel: string;
  pipeline: string;
  pipelineLabel: string;
  launchDate: string | null;
  platform: EmailPlatform | null;
  ghlLinked: boolean;
  businessModel?: "ecomm" | "b2b" | "home_service";
  nextSend: HubSend | null;
  sends: HubSend[];
  campaigns: HubCampaign[];
  activity: HubActivity[];
  memberIds: string[];
  emailOwner: string;
  logoUrl: string | null;
  category: string;
  description: string;
  status: "active" | "behind";
  launch: {
    started: boolean;
    open: number;
    total: number;
    todos: HubLaunchTodo[];
  };
  deliverables: HubLaunchTodo[];
  automations: HubLaunchTodo[];
};

type HubPayload = {
  period: string;
  periodLabel: string;
  today: string;
  counts: { total: number; behind: number; onTrack: number; met: number; launching: number };
  clients: HubClient[];
  available: Array<{ id: string; name: string }>;
};

type Filter = "all" | "behind" | "on_track" | "launching";
type SortOrder = "pace" | "remaining" | "next_send" | "alpha";

function prettyDate(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function sendLabel(status: string): string {
  if (status === "scheduled") return "Scheduled";
  if (status === "planned") return "Planned";
  if (status === "requested") return "Requested";
  if (status === "sent") return "Sent";
  return status;
}

function kindLabel(kind: HubWorkKind): string {
  return kind === "automation" ? "Automation" : "Campaign";
}

function matchesClient(c: HubClient, id: string): boolean {
  return c.id === id || (c.memberIds || []).includes(id);
}

function metricLabel(c: HubClient): string {
  if (c.quota > 0) return `${c.delivered} of ${c.quota}`;
  const autos = c.automations || [];
  if (autos.length > 0) {
    const done = autos.filter((a) => a.status === "done").length;
    return `${done} of ${autos.length}`;
  }
  if (c.campaigns.length === 1) return "1 Campaign";
  if (c.campaigns.length > 1) return `${c.campaigns.length} Campaigns`;
  return "No quota";
}

function markInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[words.length - 1][0]).toUpperCase();
}

function ClientLogo({ name, logoUrl }: { name: string; logoUrl: string | null }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [logoUrl]);
  if (logoUrl && !failed) {
    return (
      <span className="edh-logo">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={logoUrl} alt="" width={32} height={32} onError={() => setFailed(true)} />
      </span>
    );
  }
  return (
    <span className="edh-logo is-initials" aria-hidden="true">
      {markInitials(name)}
    </span>
  );
}

function paceStatus(c: HubClient): { label: string; tone: string } {
  if (c.pace === "behind") return { label: "Behind", tone: "is-behind" };
  if (c.pace === "met") return { label: "Met", tone: "is-met" };
  if (c.pace === "on_track") return { label: "On track", tone: "is-active" };
  if (c.launch.open > 0) return { label: "Launching", tone: "is-launch" };
  return { label: "No quota", tone: "is-muted" };
}

function readClientParam(): string {
  if (typeof window === "undefined") return "";
  return new URLSearchParams(window.location.search).get("client") || "";
}

function writeClientParam(id: string) {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set("client", id);
  else url.searchParams.delete("client");
  window.history.replaceState(null, "", `${url.pathname}${url.search}`);
}

function confirmRemoveFromLifecycle(name: string): boolean {
  return confirm(
    `Take ${name} off the Email Department Hub? They keep every record and you can add them back. This month and later months drop them; earlier months stay as they were.`
  );
}

async function requestRemoveFromLifecycle(
  clientId: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  const res = await fetch(`/api/lifecycle/hub/${clientId}`, { method: "DELETE" });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) return { ok: false, error: data.error || "Could not remove that client." };
  return { ok: true };
}

function ClientCards({
  clients,
  removingId,
  onSelect,
  onRemove,
}: {
  clients: HubClient[];
  removingId: string;
  onSelect: (id: string) => void;
  onRemove: (client: HubClient) => void;
}) {
  if (clients.length === 0) {
    return <p className="lh-empty">No clients match.</p>;
  }

  return (
    <div className="edh-grid">
      {clients.map((c) => {
        const status = paceStatus(c);
        const progress =
          c.quota > 0
            ? `${c.delivered} of ${c.quota}`
            : c.automations.length > 0
              ? metricLabel(c)
              : "No quota";
        const context = cardContext(c);
        const removing = removingId === c.id;
        return (
          <article key={c.id} className={`edh-card is-${c.pace}`}>
            <button type="button" className="edh-card-open" onClick={() => onSelect(c.id)}>
              <span className="edh-card-top">
                <ClientLogo name={c.name} logoUrl={c.logoUrl} />
                <span className="edh-card-name">{c.name}</span>
              </span>
              <OwnerChip slug={c.emailOwner || ""} />
              <span className="edh-card-progress">{progress}</span>
              <span className={`edh-card-status ${status.tone}`}>{status.label}</span>
              {context ? <span className="edh-card-context">{context}</span> : null}
            </button>
            <details className="edh-card-menu">
              <summary aria-label={`Actions for ${c.name}`}>···</summary>
              <button type="button" disabled={removing} onClick={() => onRemove(c)}>
                {removing ? "Removing…" : "Remove"}
              </button>
            </details>
          </article>
        );
      })}
    </div>
  );
}

function cardContext(c: HubClient): string {
  if (c.nextSend) return `Next ${prettyDate(c.nextSend.date)}`;
  if (c.launch.open > 0) {
    return `${c.launch.open} of ${c.launch.total} to launch`;
  }
  return "";
}

function PlatformSelect({
  value,
  onChange,
  id,
}: {
  value: string;
  onChange: (value: EmailPlatform | "") => void;
  id?: string;
}) {
  return (
    <select
      id={id}
      value={value}
      required
      onChange={(e) => onChange((e.target.value as EmailPlatform) || "")}
    >
      <option value="">Platform…</option>
      {EMAIL_PLATFORMS.map((p) => (
        <option key={p.slug} value={p.slug}>
          {p.label}
        </option>
      ))}
    </select>
  );
}

function AddClientForm({
  available,
  today,
  onAdded,
}: {
  available: Array<{ id: string; name: string }>;
  today: string;
  onAdded: (clientId: string) => void;
}) {
  const [clientId, setClientId] = useState("");
  const [mode, setMode] = useState<"launch" | "automations">("launch");
  const [launchDate, setLaunchDate] = useState(today);
  const [platform, setPlatform] = useState<EmailPlatform | "">("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const preview = mode === "launch" ? previewLaunchTodos(launchDate) : [];
  const canSubmit =
    mode === "automations"
      ? Boolean(clientId && !busy)
      : Boolean(clientId && launchDate && platform && preview.length && !busy);

  if (available.length === 0) {
    return <p className="edh-add-empty">Every client is already on the hub.</p>;
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/lifecycle/hub", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          mode === "automations"
            ? { clientId, mode: "automations" }
            : { clientId, mode: "launch", launchDate, platform }
        ),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(data.error || "Could not add that client.");
        return;
      }
      const added = clientId;
      setClientId("");
      setPlatform("");
      onAdded(added);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="lh-card lh-fold lh-add edh-add">
      <h2 className="edh-add-title">Add a client</h2>
      <form
        className={`lh-add-form${mode === "automations" ? " is-automations" : ""}`}
        onSubmit={(e) => void submit(e)}
      >
        <div className="lh-add-setup" role="group" aria-label="How to add them">
          <button
            type="button"
            className={`lh-add-mode ${mode === "launch" ? "on" : ""}`}
            onClick={() => setMode("launch")}
          >
            Campaign launch
          </button>
          <button
            type="button"
            className={`lh-add-mode ${mode === "automations" ? "on" : ""}`}
            onClick={() => setMode("automations")}
          >
            Automations only
          </button>
        </div>

        <div className="lh-add-row">
          <label className="lh-field">
            <span>Client</span>
            <select
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              required
              aria-label="Client"
            >
              <option value="">Pick a client…</option>
              {available.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          {mode === "launch" ? (
            <>
              <label className="lh-field">
                <span>Launch date</span>
                <input
                  type="date"
                  required
                  value={launchDate}
                  onChange={(e) => setLaunchDate(e.target.value)}
                />
              </label>
              <label className="lh-field">
                <span>Platform</span>
                <PlatformSelect value={platform} onChange={setPlatform} />
              </label>
            </>
          ) : null}
          <button type="submit" className="btn" disabled={!canSubmit}>
            {busy ? "Adding…" : "Add"}
          </button>
        </div>

        {mode === "launch" && clientId && preview.length ? (
          <p className="lh-add-preview">
            Creates{" "}
            {preview.map((item, i) => (
              <span key={item.title}>
                {i ? " · " : ""}
                {item.title.toLowerCase()} ({prettyDate(item.dueDate)})
              </span>
            ))}
          </p>
        ) : null}
        {mode === "automations" ? (
          <p className="lh-add-hint">
            Adds them with no launch to-dos. Open the client to pull live
            workflows.
          </p>
        ) : null}
        {error ? <p className="lh-error">{error}</p> : null}
      </form>
    </section>
  );
}

function ClientDetail({
  client,
  onChanged,
  onRemoved,
  onBack,
  canSeeOwnerTools,
  onOpenTools,
}: {
  client: HubClient;
  onChanged: () => void;
  onRemoved: () => void;
  onBack: () => void;
  canSeeOwnerTools: boolean;
  onOpenTools?: () => void;
}) {
  const [quotaDraft, setQuotaDraft] = useState(String(client.quota || ""));
  const [logTitle, setLogTitle] = useState("");
  const [logDate, setLogDate] = useState("");
  const [logStatus, setLogStatus] = useState<"sent" | "approved">("sent");
  const [logging, setLogging] = useState(false);
  const [logError, setLogError] = useState("");
  const [quotaError, setQuotaError] = useState("");
  const [ownerError, setOwnerError] = useState("");
  const [ownerSaving, setOwnerSaving] = useState(false);
  const [logoError, setLogoError] = useState("");
  const [logoSaving, setLogoSaving] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [studioOpen, setStudioOpen] = useState(false);
  const [removeError, setRemoveError] = useState("");
  const [crmLinked, setCrmLinked] = useState(false);
  const [analyticsTick, setAnalyticsTick] = useState(0);
  const handleCrmChange = useCallback((linked: boolean) => {
    setCrmLinked((prev) => {
      if (prev !== linked) setAnalyticsTick((n) => n + 1);
      return linked;
    });
  }, []);
  const automations = client.automations || [];
  const automationDone = automations.filter((a) => a.status === "done").length;
  const emailPct =
    client.quota > 0 ? Math.min(100, Math.round((client.delivered / client.quota) * 100)) : 0;
  const automationPct =
    automations.length > 0
      ? Math.min(100, Math.round((automationDone / automations.length) * 100))
      : 0;

  useEffect(() => {
    setQuotaDraft(String(client.quota || ""));
    setQuotaError("");
  }, [client.id, client.quota]);

  async function uploadLogo(file: File) {
    if (file.size > 2 * 1024 * 1024) {
      setLogoError("Logo must be 2 MB or smaller.");
      return;
    }
    setLogoSaving(true);
    setLogoError("");
    const body = new FormData();
    body.append("logo", file);
    const res = await fetch(`/api/revenue/clients/${client.id}/logo`, {
      method: "POST",
      body,
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    setLogoSaving(false);
    if (!res.ok) {
      setLogoError(data.error || "Could not upload that logo.");
      return;
    }
    onChanged();
  }

  async function saveOwner(next: string) {
    if (next === (client.emailOwner || "")) return;
    setOwnerSaving(true);
    setOwnerError("");
    const res = await fetch(`/api/lifecycle/hub/${client.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ emailOwner: next }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    setOwnerSaving(false);
    if (!res.ok) {
      setOwnerError(data.error || "Could not save the owner.");
      return;
    }
    onChanged();
  }

  async function saveQuota(raw: string) {
    const next = Math.max(0, Math.round(Number(raw || 0)));
    if (!Number.isFinite(next)) {
      setQuotaError("Enter a whole number.");
      setQuotaDraft(String(client.quota || ""));
      return;
    }
    if (next === client.quota) {
      setQuotaDraft(String(client.quota || ""));
      return;
    }
    setQuotaError("");
    const res = await fetch(`/api/lifecycle/hub/${client.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ quota: next }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      setQuotaError(data.error || "Could not save that count.");
      setQuotaDraft(String(client.quota || ""));
      return;
    }
    onChanged();
  }

  async function submitLog(e: FormEvent) {
    e.preventDefault();
    const title = logTitle.trim();
    if (!title) {
      setLogError("Add a title.");
      return;
    }
    setLogging(true);
    setLogError("");
    try {
      const res = await fetch(`/api/lifecycle/hub/${client.id}/campaigns`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          sentOn: logDate || undefined,
          status: logStatus,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setLogError(data.error || "Could not log that campaign.");
        return;
      }
      setLogTitle("");
      setLogDate("");
      setLogStatus("sent");
      onChanged();
    } finally {
      setLogging(false);
    }
  }

  async function removeFromLifecycle() {
    if (!confirmRemoveFromLifecycle(client.name)) return;
    setRemoving(true);
    setRemoveError("");
    try {
      const result = await requestRemoveFromLifecycle(client.id);
      if (!result.ok) {
        setRemoveError(result.error);
        return;
      }
      onRemoved();
    } finally {
      setRemoving(false);
    }
  }

  const activity = client.activity || [];
  const thisMonth = activity.filter((a) => a.date);
  const inReview = activity.filter((a) => !a.date);
  const sentThisMonth = activity.filter((a) => a.status === "sent").length;
  const headerBits = [
    emailPlatformLabel(client.platform),
    client.launchDate ? `Launch ${prettyDate(client.launchDate)}` : "",
    client.nextSend
      ? `Next ${prettyDate(client.nextSend.date)}`
      : sentThisMonth
        ? `${sentThisMonth} sent this month`
        : "",
  ].filter(Boolean);

  return (
    <div className="lh-detail">
      <div className="lh-detail-bar">
        <button type="button" className="btn btn-ghost" onClick={onBack}>
          ← All clients
        </button>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          disabled={removing}
          onClick={() => void removeFromLifecycle()}
        >
          {removing ? "Removing…" : "Remove from hub"}
        </button>
      </div>
      {removeError ? <p className="lh-error">{removeError}</p> : null}
      <header className="lh-detail-head">
        <div className="edh-account-id">
          <ClientLogo name={client.name} logoUrl={client.logoUrl} />
          <div>
            <h2>{client.name}</h2>
            {headerBits.length ? <p className="muted">{headerBits.join(" · ")}</p> : null}
            <label className="edh-logo-upload">
              {logoSaving ? "Saving…" : "Logo"}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml,.png,.jpg,.jpeg,.webp,.gif,.svg"
                disabled={logoSaving}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void uploadLogo(file);
                }}
              />
            </label>
            {logoError ? <p className="lh-error">{logoError}</p> : null}
          </div>
        </div>
        <div className="lh-detail-side">
          <label className="lh-owner-set">
            <span>Owner</span>
            <OwnerFilter
              mode="assign"
              align="end"
              value={client.emailOwner || ""}
              ariaLabel="Account owner"
              disabled={ownerSaving}
              onChange={(next) => void saveOwner(next)}
            />
          </label>
          {ownerError ? <p className="lh-error">{ownerError}</p> : null}
          <span className={`lh-pace is-${client.pace}`}>{client.paceLabel}</span>
        </div>
      </header>

      <AccountPlaybookPanels
        key={`pb-${client.id}`}
        clientId={client.id}
        memberIds={client.memberIds || []}
        onOpenChange={setStudioOpen}
      />

      {!studioOpen ? (
      <div className="lh-detail-layout">
      <ChannelAnalyticsPanel
        key={`email-${client.id}-${analyticsTick}`}
        clientId={client.id}
        memberIds={client.memberIds || []}
        ghlLinked={Boolean(client.ghlLinked)}
        crmLinked={crmLinked}
        businessModel={client.businessModel || "home_service"}
        onOpenTools={onOpenTools}
      />

      <HubFoldCard className="lh-quota" title="Deliverables">
        {client.quota > 0 ? (
          <>
            <p className="lh-quota-num">
              <strong>{client.delivered}</strong>
              <span> of {client.quota}</span>
            </p>
            <p className="lh-quota-label">campaign emails done this month</p>
            <div className={`lh-bar is-${client.pace}`}>
              <div className="lh-bar-fill" style={{ width: `${emailPct}%` }} />
            </div>
            <p className="lh-card-note">
              {client.pace === "met"
                ? "Contract met for the month. Automations do not count toward it."
                : client.remaining === 1
                  ? "1 campaign email still owed this month."
                  : `${client.remaining} campaign emails still owed this month.`}{" "}
              Same count as Campaigns, Clients view.{" "}
              <Link href={`/admin/campaigns?view=clients&client=${encodeURIComponent(client.id)}`}>
                Track it there
              </Link>
            </p>
            {automations.length > 0 ? (
              <p className="lh-card-note">
                {automationDone} of {automations.length} contracted automations set up.
              </p>
            ) : null}
          </>
        ) : automations.length > 0 ? (
          <>
            <p className="lh-quota-num">
              <strong>{automationDone}</strong>
              <span> of {automations.length}</span>
            </p>
            <p className="lh-quota-label">contracted automations set up</p>
            <div className={`lh-bar is-${client.pace}`}>
              <div className="lh-bar-fill" style={{ width: `${automationPct}%` }} />
            </div>
            <p className="lh-card-note">
              {automationDone === automations.length
                ? "All contracted automations are set up. Check them off as they go live."
                : automations.length - automationDone === 1
                  ? "1 automation still owed. Check it off when it’s live."
                  : `${automations.length - automationDone} automations still owed. Check them off when they’re live.`}
            </p>
          </>
        ) : (
          <p className="lh-card-note">
            No monthly campaign quota. Add the automations this account is contracted for, or set
            emails per month.
          </p>
        )}

        <div className="lh-quota-tools">
          <label className="lh-field">
            <span>Campaign emails /mo</span>
            <input
              type="number"
              min={0}
              max={99}
              value={quotaDraft}
              onChange={(e) => setQuotaDraft(e.target.value)}
              onBlur={() => void saveQuota(quotaDraft)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  (e.target as HTMLInputElement).blur();
                }
              }}
              aria-label="Contracted campaign emails per month"
            />
          </label>
          {quotaError ? <p className="lh-error">{quotaError}</p> : null}
          {client.quota > 0 ? (
            <p className="lh-card-note">
              Set this to 0 if the account is moving from monthly sends to a set list of automations.
            </p>
          ) : null}

          <div className="lh-quota-block">
            <span className="lh-log-label">Automations to set up</span>
            <ChecklistBlock
              items={automations}
              empty="Add each automation this account is contracted for — welcome series, abandoned cart, and so on. Paste one per line."
              addLabel="Add automations"
              placeholder={"Welcome series\nAbandoned cart\nReview request"}
              kind="automation"
              clientId={client.id}
              onChanged={onChanged}
            />
          </div>

          <ChecklistBlock
            items={client.deliverables || []}
            empty="Add LinkedIn, SMS, landing pages, or other contracted work."
            addLabel="Add deliverable"
            placeholder="e.g. LinkedIn campaigns"
            kind="deliverable"
            clientId={client.id}
            onChanged={onChanged}
          />

          <form className="lh-log-form" onSubmit={(e) => void submitLog(e)}>
            <span className="lh-log-label">Log campaign</span>
            <input
              type="text"
              value={logTitle}
              onChange={(e) => setLogTitle(e.target.value)}
              placeholder="Title"
              aria-label="Campaign title"
            />
            <div className="lh-log-row">
              <input
                type="date"
                value={logDate}
                onChange={(e) => setLogDate(e.target.value)}
                aria-label="Sent date"
              />
              <select
                value={logStatus}
                onChange={(e) => setLogStatus(e.target.value as "sent" | "approved")}
                aria-label="Status"
              >
                <option value="sent">Sent</option>
                <option value="approved">Approved</option>
              </select>
              <button type="submit" className="btn btn-sm" disabled={logging}>
                {logging ? "Saving…" : "Log"}
              </button>
            </div>
            {logError ? <p className="lh-error">{logError}</p> : null}
          </form>
        </div>
      </HubFoldCard>

      <HubFoldCard
        className="lh-month-card"
        title="This month"
        actions={
          <span className="lh-card-links">
            {canSeeOwnerTools ? (
              <Link href="/admin/calendar" className="lh-link">
                Calendar
              </Link>
            ) : null}
            <Link href="/admin/campaigns" className="lh-link">
              Campaigns
            </Link>
          </span>
        }
      >
        {thisMonth.length === 0 && inReview.length === 0 ? (
          <p className="lh-card-note">Nothing sent or scheduled yet this month.</p>
        ) : (
          <ul className="lh-timeline">
            {thisMonth.map((row) => (
              <ActivityRow key={row.id} row={row} canSeeOwnerTools={canSeeOwnerTools} />
            ))}
          </ul>
        )}
        {inReview.length > 0 ? (
          <>
            <h4 className="lh-subhead">Still in review</h4>
            <ul className="lh-timeline">
              {inReview.map((row) => (
                <ActivityRow key={row.id} row={row} canSeeOwnerTools={canSeeOwnerTools} />
              ))}
            </ul>
          </>
        ) : null}
      </HubFoldCard>

      <ClientWorkflowsPanel
        key={`wf-${client.id}`}
        clientId={client.id}
        memberIds={client.memberIds || []}
        ghlLinked={Boolean(client.ghlLinked)}
        onOpenTools={onOpenTools}
      />

      <ClientIntegrationsPanel
        key={`crm-${client.id}`}
        clientId={client.id}
        onChange={handleCrmChange}
      />
      </div>
      ) : null}
    </div>
  );
}

function ActivityRow({
  row,
  canSeeOwnerTools,
}: {
  row: HubActivity;
  canSeeOwnerTools: boolean;
}) {
  const href =
    row.href === "/admin/calendar" && !canSeeOwnerTools ? null : row.href;
  const status =
    row.source === "campaign" ? operatorStatusLabel(row.status, null) : sendLabel(row.status);
  const title = href ? (
    <Link href={href} className="lh-row-title">
      {row.title}
    </Link>
  ) : (
    <span className="lh-row-title">{row.title}</span>
  );
  return (
    <li className={`lh-time-row ${row.status === "sent" ? "is-sent" : ""}`}>
      <span className={`lh-kind is-${row.kind}`}>{kindLabel(row.kind)}</span>
      {title}
      <span className="lh-row-meta">
        {row.date ? prettyDate(row.date) : status}
        {row.date ? ` · ${status}` : ""}
        {row.kind === "automation"
          ? " · doesn’t count"
          : row.source === "campaign" && !row.delivered
            ? " · not with the client yet"
            : ""}
      </span>
    </li>
  );
}

const HUB_TOOLS: Array<{ id: HubTool; label: string }> = [
  { id: "wins", label: "Email & SMS wins" },
  { id: "conversions", label: "Conversion log" },
  { id: "subjects", label: "Subject lines" },
  { id: "automations", label: "Automations" },
  { id: "report", label: "Account report" },
  { id: "tools", label: "GHL tools" },
  { id: "sops", label: "Playbooks" },
  { id: "knowledge", label: "Knowledge" },
  { id: "notes", label: "Notes" },
  { id: "linkedin", label: "LinkedIn" },
];

type HubTool =
  | "subjects"
  | "linkedin"
  | "automations"
  | "sops"
  | "knowledge"
  | "notes"
  | "report"
  | "tools"
  | "wins"
  | "conversions";

export function ClientHub({
  onOpenTools,
  onOpenTool,
}: {
  onOpenTools?: () => void;
  onOpenTool?: (tool: HubTool) => void;
} = {}) {
  const [data, setData] = useState<HubPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [denied, setDenied] = useState(false);
  const [canSeeOwnerTools, setCanSeeOwnerTools] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const [urlReady, setUrlReady] = useState(false);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [ownerFilter, setOwnerFilter] = useState("all");
  const [adding, setAdding] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [sortOrder, setSortOrder] = useState<SortOrder>("pace");
  const [period, setPeriod] = useState<string>(() => currentPeriod());
  const [removingId, setRemovingId] = useState("");
  const router = useRouter();

  const load = useCallback(async (targetPeriod = period) => {
    const res = await fetch(`/api/lifecycle/hub?period=${encodeURIComponent(targetPeriod)}`);
    if (res.status === 401) {
      setDenied(true);
      setLoading(false);
      return;
    }
    if (res.ok) setData(await res.json());
    setLoading(false);
  }, [period]);

  useEffect(() => {
    void load(period);
  }, [load, period]);

  useEffect(() => {
    fetch("/api/auth")
      .then((res) => (res.ok ? res.json() : null))
      .then((auth) => {
        if (!auth?.authenticated) return;
        setCanSeeOwnerTools(
          hasOwnerToolsAccess({
            role: auth.role,
            person: auth.person || null,
            owner: Boolean(auth.owner),
            impersonating: Boolean(auth.impersonating),
          })
        );
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    setSelectedId(readClientParam());
    setUrlReady(true);
    function onPopState() {
      setSelectedId(readClientParam());
    }
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const filtered = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    const list = data.clients.filter((c) => {
      if (q && !c.name.toLowerCase().includes(q)) return false;
      if (!matchesOwnerFilter(c.emailOwner || "", ownerFilter)) return false;
      if (filter === "behind") return c.pace === "behind";
      if (filter === "on_track") return c.pace === "on_track";
      if (filter === "launching") return c.launch.open > 0;
      return true;
    });
    if (sortOrder === "alpha") {
      return [...list].sort((a, b) => a.name.localeCompare(b.name));
    }
    if (sortOrder === "remaining") {
      return [...list].sort(
        (a, b) => b.remaining - a.remaining || a.name.localeCompare(b.name)
      );
    }
    if (sortOrder === "next_send") {
      return [...list].sort((a, b) => {
        const da = a.nextSend?.date || "9999-99-99";
        const db = b.nextSend?.date || "9999-99-99";
        return da.localeCompare(db) || a.name.localeCompare(b.name);
      });
    }
    return list;
  }, [data, query, filter, ownerFilter, sortOrder]);

  useEffect(() => {
    if (!data || !urlReady || !selectedId) return;
    if (data.clients.some((c) => matchesClient(c, selectedId))) return;
    setSelectedId("");
    writeClientParam("");
  }, [data, selectedId, urlReady]);

  function select(id: string) {
    setSelectedId(id);
    writeClientParam(id);
  }

  function clearSelection() {
    setSelectedId("");
    writeClientParam("");
  }

  async function removeCard(client: HubClient) {
    if (!confirmRemoveFromLifecycle(client.name)) return;
    setRemovingId(client.id);
    try {
      const result = await requestRemoveFromLifecycle(client.id);
      if (!result.ok) {
        window.alert(result.error);
        return;
      }
      if (selectedId === client.id) clearSelection();
      await load();
    } finally {
      setRemovingId("");
    }
  }

  if (denied) {
    return <p className="lh-empty">Sign in to see clients.</p>;
  }
  if (loading) {
    return <p className="lh-empty">Loading clients…</p>;
  }
  if (!data) {
    return <p className="lh-empty">Could not load clients.</p>;
  }

  const selected = data.clients.find((c) => matchesClient(c, selectedId)) || null;

  if (selected) {
    return (
      <div className="lh lh-detail-page">
        <ClientDetail
          client={selected}
          onChanged={() => void load()}
          onRemoved={() => {
            clearSelection();
            void load();
          }}
          onBack={clearSelection}
          canSeeOwnerTools={canSeeOwnerTools}
          onOpenTools={onOpenTools}
        />
      </div>
    );
  }

  const nowPeriod = currentPeriod();
  const counts = paceCounts(
    filtered.map((client) => ({ pace: client.pace, launchOpen: client.launch.open }))
  );

  return (
    <div className="lh lh-grid-page">
      <div className="edh-toolbar">
        <div className="lh-month-switch">
          <button
            type="button"
            className="lh-month-btn"
            onClick={() => setPeriod((p) => shiftPeriod(p, -1))}
            aria-label="Previous month"
            title="Previous month"
          >
            ‹
          </button>
          <p className="lh-kicker">{data.periodLabel}</p>
          <button
            type="button"
            className="lh-month-btn"
            onClick={() => setPeriod((p) => shiftPeriod(p, 1))}
            aria-label="Next month"
            title="Next month"
          >
            ›
          </button>
          {data.period !== nowPeriod ? (
            <button type="button" className="lh-month-today" onClick={() => setPeriod(nowPeriod)}>
              This month
            </button>
          ) : null}
        </div>
        <input
          className="lh-search edh-search"
          type="search"
          placeholder="Find a client"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Find a client"
        />
        <label className="edh-field">
          <span>Owner</span>
          <OwnerFilter
            mode="filter"
            value={ownerFilter}
            ariaLabel="Filter by owner"
            onChange={setOwnerFilter}
          />
        </label>
        <label className="edh-field">
          <span>Status</span>
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value as Filter)}
            aria-label="Filter by status"
          >
            <option value="all">All</option>
            <option value="behind">Behind</option>
            <option value="on_track">On track</option>
            <option value="launching">Launching</option>
          </select>
        </label>
        <label className="edh-field">
          <span>Sort</span>
          <select
            value={sortOrder}
            onChange={(e) => setSortOrder(e.target.value as SortOrder)}
            aria-label="Sort clients"
          >
            <option value="pace">Pace</option>
            <option value="remaining">Remaining</option>
            <option value="next_send">Next send</option>
            <option value="alpha">A–Z</option>
          </select>
        </label>
        <div className="edh-more">
          <button
            type="button"
            className="edh-more-btn"
            aria-expanded={moreOpen}
            aria-haspopup="menu"
            onClick={() => setMoreOpen((open) => !open)}
          >
            More
          </button>
          {moreOpen ? (
            <div className="edh-more-panel" role="menu">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMoreOpen(false);
                  setAdding((open) => !open);
                }}
              >
                {adding ? "Close add client" : "Add a client"}
                {data.available.length ? ` · ${data.available.length}` : ""}
              </button>
              {HUB_TOOLS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMoreOpen(false);
                    onOpenTool?.(item.id);
                  }}
                >
                  {item.label}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      </div>
      <p className="edh-counts">
        {counts.behind} behind · {counts.onTrack} on track · {counts.met} met
        {counts.launching ? ` · ${counts.launching} launching` : ""}
      </p>
      {adding ? (
        <AddClientForm
          available={data.available}
          today={data.today}
          onAdded={(id) => {
            setAdding(false);
            void load().then(() => select(id));
          }}
        />
      ) : null}
      <ClientCards
        clients={filtered}
        removingId={removingId}
        onSelect={(id) => {
          const q = new URLSearchParams();
          if (period) q.set("period", period);
          const search = q.toString();
          router.push(`/admin/lifecycle/clients/${id}${search ? `?${search}` : ""}`);
        }}
        onRemove={(c) => void removeCard(c)}
      />
    </div>
  );
}
