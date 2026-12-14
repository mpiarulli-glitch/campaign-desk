"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { StatusBadge } from "@/components/StatusBadge";
import {
  MONTH_DESK_NEXT_MONTH_RULE,
  MONTH_DESK_THIS_MONTH_RULE,
  countsTowardThisMonthDesk,
  deliverableText,
  sortDeskCards,
  type MonthDeskCard,
  type MonthDeskFolder,
  type MonthDeskTone,
} from "@/lib/campaign-month-desk";
import type { DeskExtra } from "@/lib/campaign-month-desk-actions";
import { formatPacificSend, isValidPeriod } from "@/lib/period";
import { matchesOwnerFilter } from "@/lib/email-owner";
import { OwnerChip, OwnerFilter } from "@/components/EmailOwner";

type SummaryCard = Omit<MonthDeskCard, "months">;

type DeskPayload = {
  period: string;
  nextPeriod: string;
  canSetTarget: boolean;
  canArchive?: boolean;
  archived?: boolean;
  canMarkDone?: boolean;
  extras?: DeskExtra[];
  rules: { thisMonth: string; nextMonth: string };
  clients?: SummaryCard[];
  client?: MonthDeskCard;
};

type ClientListing = "attention" | "name" | "archived";

const AVATAR_COLORS = [
  "#0ea5e9",
  "#10b981",
  "#8b5cf6",
  "#ef4444",
  "#f59e0b",
  "#ec4899",
];

function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[words.length - 1][0]).toUpperCase();
}

function avatarColor(name: string): string {
  let sum = 0;
  for (let i = 0; i < name.length; i++) sum += name.charCodeAt(i);
  return AVATAR_COLORS[sum % AVATAR_COLORS.length];
}

function toneClass(tone: MonthDeskTone): string {
  if (tone === "complete") return "is-met";
  if (tone === "partial") return "is-partial";
  if (tone === "behind") return "is-behind";
  return "is-unset";
}

function readParams(): { client: string; month: string } {
  if (typeof window === "undefined") return { client: "", month: "" };
  const params = new URLSearchParams(window.location.search);
  return {
    client: params.get("client") || "",
    month: params.get("month") || "",
  };
}

function writeParams(client: string, month: string) {
  const url = new URL(window.location.href);
  url.searchParams.set("view", "clients");
  if (client) url.searchParams.set("client", client);
  else url.searchParams.delete("client");
  if (month && client) url.searchParams.set("month", month);
  else url.searchParams.delete("month");
  const next = `${url.pathname}${url.search}${url.hash}`;
  const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  if (next !== current) window.history.pushState(null, "", next);
}

function ProgressFigure({
  kicker,
  done,
  target,
  tone,
  rule,
  prominent,
}: {
  kicker: string;
  done: number;
  target: number;
  tone: MonthDeskTone;
  rule: string;
  prominent?: boolean;
}) {
  const pct = target > 0 ? Math.min(100, Math.round((done / target) * 100)) : 0;
  const text = deliverableText(done, target);
  return (
    <div className={`cmd-fig ${prominent ? "is-prominent" : ""} ${toneClass(tone)}`}>
      <div className="cmd-fig-line">
        <span className="cmd-kicker">{kicker}</span>
        <span className={`cmd-num ${toneClass(tone)}`} title={rule}>
          {text}
        </span>
      </div>
      {target > 0 ? (
        <div
          className="cmd-meter"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={target}
          aria-valuenow={Math.min(done, target)}
          aria-label={`${kicker} ${text}. ${rule}`}
        >
          <span className={`cmd-meter-fill ${toneClass(tone)}`} style={{ width: `${pct}%` }} />
        </div>
      ) : null}
    </div>
  );
}

function daysLeftIn(period: string): number {
  const [y, m] = period.split("-").map(Number);
  if (!y || !m) return 0;
  const now = new Date();
  const thisPeriod = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  if (period !== thisPeriod) return 0;
  const last = new Date(y, m, 0).getDate();
  return Math.max(0, last - now.getDate() + 1);
}

function shortDay(iso: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

/** Done this month, or still open. Older finished extras drop off the list. */
function extraIsCurrent(extra: DeskExtra): boolean {
  if (!extra.done) return true;
  if (!extra.completedAt) return false;
  const done = new Date(extra.completedAt);
  const now = new Date();
  return done.getFullYear() === now.getFullYear() && done.getMonth() === now.getMonth();
}

function ClientMark({ name, logoUrl }: { name: string; logoUrl: string | null }) {
  const [failed, setFailed] = useState(false);
  if (logoUrl && !failed) {
    return (
      <span className="snap-pick-logo cmd-logo-tile">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={logoUrl} alt="" width={44} height={44} onError={() => setFailed(true)} />
      </span>
    );
  }
  return (
    <span className="snap-pick-logo is-initials" style={{ background: avatarColor(name) }}>
      {initials(name)}
    </span>
  );
}

export function CampaignMonthDesk() {
  const [cards, setCards] = useState<SummaryCard[]>([]);
  const [detail, setDetail] = useState<MonthDeskCard | null>(null);
  const [canSetTarget, setCanSetTarget] = useState(false);
  const [clientKey, setClientKey] = useState("");
  const [month, setMonth] = useState("");
  const [query, setQuery] = useState("");
  const [ownerFilter, setOwnerFilter] = useState("all");
  const [listing, setListing] = useState<ClientListing>("attention");
  const [canArchive, setCanArchive] = useState(false);
  const [clientArchived, setClientArchived] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [confirmUnarchiveId, setConfirmUnarchiveId] = useState("");
  const [archiving, setArchiving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [targetDraft, setTargetDraft] = useState("");
  const [editingTarget, setEditingTarget] = useState(false);
  const [savingTarget, setSavingTarget] = useState(false);
  const [cardTargetKey, setCardTargetKey] = useState("");
  const [cardTargetDraft, setCardTargetDraft] = useState("");
  const [websiteDraft, setWebsiteDraft] = useState("");
  const [editingWebsite, setEditingWebsite] = useState(false);
  const [savingWebsite, setSavingWebsite] = useState(false);
  const [logoNote, setLogoNote] = useState("");
  const [savingLogo, setSavingLogo] = useState(false);
  const logoInputRef = useRef<HTMLInputElement>(null);
  const [canMarkDone, setCanMarkDone] = useState(false);
  const [extras, setExtras] = useState<DeskExtra[]>([]);
  const [markKey, setMarkKey] = useState("");
  const [markTitle, setMarkTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [extraTitle, setExtraTitle] = useState("");
  const [extraKind, setExtraKind] = useState<"deliverable" | "automation">("deliverable");

  const loadSummary = useCallback(async () => {
    const archived = listing === "archived";
    const res = await fetch(
      archived ? "/api/campaigns/month-desk?archived=1" : "/api/campaigns/month-desk"
    );
    if (res.status === 401) {
      window.location.href = "/login";
      return;
    }
    if (!res.ok) {
      setError("Could not load clients.");
      setLoading(false);
      return;
    }
    const data = (await res.json()) as DeskPayload;
    setCards(data.clients || []);
    setCanSetTarget(Boolean(data.canSetTarget));
    setCanArchive(Boolean(data.canArchive));
    setCanMarkDone(Boolean(data.canMarkDone));
    setLoading(false);
  }, [listing]);

  const loadDetail = useCallback(async (key: string) => {
    const res = await fetch(`/api/campaigns/month-desk?client=${encodeURIComponent(key)}`);
    if (res.status === 401) {
      window.location.href = "/login";
      return;
    }
    if (!res.ok) {
      setError("Could not open that client.");
      setDetail(null);
      return;
    }
    const data = (await res.json()) as DeskPayload;
    setDetail(data.client || null);
    setExtras(data.extras || []);
    setCanMarkDone(Boolean(data.canMarkDone));
    setClientArchived(Boolean(data.archived));
    setConfirmArchive(false);
    setCanSetTarget(Boolean(data.canSetTarget));
    setCanArchive(Boolean(data.canArchive));
    setTargetDraft(String(data.client?.target || ""));
    setWebsiteDraft(data.client?.website || "");
    setEditingWebsite(false);
    setLogoNote("");
  }, []);

  useEffect(() => {
    const params = readParams();
    setClientKey(params.client);
    setMonth(params.month);
    void loadSummary();
    if (params.client) void loadDetail(params.client);

    const onPop = () => {
      const next = readParams();
      setClientKey(next.client);
      setMonth(next.month);
      if (next.client) void loadDetail(next.client);
      else setDetail(null);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [loadDetail, loadSummary]);

  const visibleCards = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matched = cards.filter((card) => {
      if (q && !card.name.toLowerCase().includes(q)) return false;
      return matchesOwnerFilter(card.emailOwner || "", ownerFilter);
    });
    return sortDeskCards(matched, listing === "name" ? "name" : "attention");
  }, [cards, query, listing, ownerFilter]);

  async function deskAction(body: Record<string, unknown>): Promise<boolean> {
    setBusy(true);
    setActionError("");
    const res = await fetch("/api/campaigns/month-desk/actions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      setActionError(typeof data.error === "string" ? data.error : "That did not save. Try again.");
      return false;
    }
    return true;
  }

  async function markEmailDone(clientId: string, key: string) {
    const ok = await deskAction({ action: "mark_email", clientId, title: markTitle });
    if (!ok) return;
    setMarkKey("");
    setMarkTitle("");
    await loadSummary();
    if (clientKey === key) await loadDetail(key);
  }

  async function undoEmailDone(campaignId: string) {
    if (!detail?.id) return;
    const ok = await deskAction({ action: "undo_email", clientId: detail.id, campaignId });
    if (!ok) return;
    await loadSummary();
    await loadDetail(detail.key);
  }

  async function toggleExtra(extra: DeskExtra) {
    if (!detail?.id) return;
    setExtras((list) =>
      list.map((item) => (item.id === extra.id ? { ...item, done: !extra.done } : item))
    );
    // Reload either way: on success to pick up the done date, on failure to
    // put the checkbox back.
    await deskAction({
      action: "toggle_extra",
      clientId: detail.id,
      todoId: extra.id,
      done: !extra.done,
    });
    await loadDetail(detail.key);
  }

  async function addExtra() {
    if (!detail?.id || !extraTitle.trim()) return;
    const ok = await deskAction({
      action: "add_extra",
      clientId: detail.id,
      kind: extraKind,
      title: extraTitle,
    });
    if (!ok) return;
    setExtraTitle("");
    await loadDetail(detail.key);
  }

  function openClient(key: string) {
    setClientKey(key);
    setMonth("");
    setEditingTarget(false);
    setEditingWebsite(false);
    setLogoNote("");
    writeParams(key, "");
    void loadDetail(key);
  }

  function closeClient() {
    setClientKey("");
    setMonth("");
    setDetail(null);
    setEditingTarget(false);
    writeParams("", "");
  }

  function openMonth(period: string) {
    setMonth(period);
    writeParams(clientKey, period);
  }

  async function saveCardTarget(card: SummaryCard) {
    if (!card.id) return;
    const next = Math.max(0, Math.round(Number(cardTargetDraft)));
    if (!Number.isFinite(next)) return;
    setSavingTarget(true);
    setError("");
    const res = await fetch(`/api/revenue/clients/${card.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ monthlyEmailQuota: next }),
    });
    setSavingTarget(false);
    if (!res.ok) {
      setError("Could not save the monthly deliverables.");
      return;
    }
    setCardTargetKey("");
    await loadSummary();
  }

  async function saveTarget(raw: string) {
    if (!detail?.id) return;
    const next = Math.max(0, Math.round(Number(raw)));
    if (!Number.isFinite(next)) return;
    setSavingTarget(true);
    setError("");
    const res = await fetch(`/api/revenue/clients/${detail.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ monthlyEmailQuota: next }),
    });
    setSavingTarget(false);
    if (!res.ok) {
      setError("Could not save the monthly deliverables.");
      return;
    }
    setEditingTarget(false);
    await loadSummary();
    await loadDetail(detail.key);
  }

  async function saveWebsite(raw: string) {
    if (!detail?.id) return;
    const next = raw.trim();
    if (next === (detail.website || "")) {
      setEditingWebsite(false);
      return;
    }
    setSavingWebsite(true);
    setLogoNote("");
    const res = await fetch(`/api/revenue/clients/${detail.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ website: next }),
    });
    setSavingWebsite(false);
    if (!res.ok) {
      setLogoNote("Could not save the website.");
      return;
    }
    setEditingWebsite(false);
    await loadSummary();
    await loadDetail(detail.key);
  }

  async function uploadLogo(file: File) {
    if (!detail?.id) return;
    if (file.size > 2 * 1024 * 1024) {
      setLogoNote("Logo must be 2 MB or smaller.");
      return;
    }
    setSavingLogo(true);
    setLogoNote("");
    const body = new FormData();
    body.append("logo", file);
    const res = await fetch(`/api/revenue/clients/${detail.id}/logo`, {
      method: "POST",
      body,
    });
    const data = await res.json().catch(() => ({}));
    setSavingLogo(false);
    if (!res.ok) {
      setLogoNote(typeof data.error === "string" ? data.error : "Could not upload that logo.");
      return;
    }
    await loadSummary();
    await loadDetail(detail.key);
  }

  async function setArchived(id: string, archived: boolean) {
    setArchiving(true);
    setError("");
    const res = await fetch(`/api/revenue/clients/${id}/archive`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ archived }),
    });
    setArchiving(false);
    if (res.status === 401) {
      setError("Only an admin can archive a client.");
      return;
    }
    if (!res.ok) {
      setError(archived ? "Could not archive that client." : "Could not unarchive that client.");
      return;
    }
    setConfirmArchive(false);
    setConfirmUnarchiveId("");
    if (archived) closeClient();
    await loadSummary();
    if (!archived && clientKey === id) {
      setClientArchived(false);
      await loadDetail(id);
    }
  }

  async function refreshLogo() {
    if (!detail?.id) return;
    setSavingLogo(true);
    setLogoNote("");
    const res = await fetch(`/api/revenue/clients/${detail.id}/logo/refresh`, {
      method: "POST",
    });
    const data = await res.json().catch(() => ({}));
    setSavingLogo(false);
    if (!res.ok) {
      setLogoNote(typeof data.error === "string" ? data.error : "Could not refresh that logo.");
      return;
    }
    await loadSummary();
    await loadDetail(detail.key);
  }

  const openFolder: MonthDeskFolder | null = useMemo(() => {
    if (!detail) return null;
    const selected =
      month && isValidPeriod(month)
        ? detail.months.find((folder) => folder.period === month)
        : detail.months.find((folder) => folder.role === "next");
    return selected || detail.months[0] || null;
  }, [detail, month]);

  function renderTracker(card: MonthDeskCard) {
    const current = card.months.find((item) => item.role === "current");
    const rows = current?.campaigns || [];
    const done = rows.filter((row) =>
      countsTowardThisMonthDesk(row.status, row.approved_channel, row.sent_for_approval_at)
    );
    const open = rows.filter(
      (row) => !countsTowardThisMonthDesk(row.status, row.approved_channel, row.sent_for_approval_at)
    );
    const target = card.target;
    const empty = Math.max(0, target - done.length - open.length);
    const daysLeft = daysLeftIn(card.thisMonth.period);
    const shownExtras = extras.filter(extraIsCurrent);
    const extrasDone = shownExtras.filter((extra) => extra.done).length;
    const canEdit = canMarkDone && Boolean(card.id);
    const markFormOpen = markKey === `detail:${card.key}`;
    const status =
      target <= 0
        ? "No monthly target set"
        : done.length >= target
          ? "All done for the month"
          : `${target - done.length} still to go`;

    return (
      <section className="cmd-track" aria-label={`${card.thisMonth.label} checklist`}>
        <header className="cmd-track-head">
          <div>
            <p className="eyebrow">This month</p>
            <h3 className="h2">
              {card.thisMonth.label}: {deliverableText(done.length, target)} done
            </h3>
          </div>
          <p className={`cmd-track-status ${toneClass(card.thisMonth.tone)}`}>
            {status}
            {daysLeft > 0 && target > done.length
              ? `, ${daysLeft} ${daysLeft === 1 ? "day" : "days"} left`
              : ""}
          </p>
        </header>
        {actionError ? <p className="error">{actionError}</p> : null}

        <ul className="cmd-checks" aria-label="Emails this month">
          {done.map((row) => (
            <li key={row.emailId ? `${row.id}:${row.emailId}` : row.id} className="cmd-check is-done">
              <span className="cmd-box is-done" aria-hidden="true">✓</span>
              <span className="cmd-check-body">
                {row.markedDone ? (
                  <span className="cmd-check-title">{row.title}</span>
                ) : (
                  <Link href={`/admin/campaigns/${row.id}`} className="cmd-check-title">
                    {row.title}
                  </Link>
                )}
                <span className="cmd-check-meta">
                  {row.markedDone ? row.note || "Marked done by hand" : "Counted from the campaign"}
                </span>
              </span>
              {row.markedDone && canEdit ? (
                <button
                  type="button"
                  className="cmd-link-btn"
                  disabled={busy}
                  onClick={() => void undoEmailDone(row.id)}
                >
                  Undo
                </button>
              ) : (
                <StatusBadge status={row.status} approvedChannel={row.approved_channel} />
              )}
            </li>
          ))}
          {open.map((row) => (
            <li key={row.emailId ? `${row.id}:${row.emailId}` : row.id} className="cmd-check">
              <span className="cmd-box" aria-hidden="true" />
              <span className="cmd-check-body">
                <Link href={`/admin/campaigns/${row.id}`} className="cmd-check-title">
                  {row.title}
                </Link>
                <span className="cmd-check-meta">Counts once sent for client approval</span>
              </span>
              <StatusBadge status={row.status} approvedChannel={row.approved_channel} />
            </li>
          ))}
          {Array.from({ length: empty }).map((_, index) => (
            <li key={`empty-${index}`} className="cmd-check is-empty">
              <span className="cmd-box" aria-hidden="true" />
              <span className="cmd-check-body">
                <span className="cmd-check-title">
                  Email {done.length + open.length + index + 1}
                </span>
                <span className="cmd-check-meta">Nothing filed yet</span>
              </span>
            </li>
          ))}
        </ul>

        {canEdit ? (
          markFormOpen ? (
            <form
              className="cmd-mark-form"
              onSubmit={(e) => {
                e.preventDefault();
                void markEmailDone(card.id!, card.key);
              }}
            >
              <input
                type="text"
                autoFocus
                value={markTitle}
                maxLength={200}
                placeholder="What went out? (optional)"
                aria-label="Name of the email that went out"
                onChange={(e) => setMarkTitle(e.target.value)}
              />
              <button type="submit" className="btn btn-sm" disabled={busy}>
                {busy ? "Saving…" : "Mark done"}
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setMarkKey("")}>
                Cancel
              </button>
            </form>
          ) : (
            <button
              type="button"
              className="btn btn-sm cmd-mark-btn"
              onClick={() => {
                setMarkKey(`detail:${card.key}`);
                setMarkTitle("");
              }}
            >
              Mark an email done
            </button>
          )
        ) : null}
        <p className="cmd-hint">
          For an email that went out without a campaign in the app. It counts
          toward this month as soon as you save it.
        </p>

        <div className="cmd-extras">
          <h4>
            Extras and automations
            {shownExtras.length > 0 ? (
              <span className="cmd-extras-count">
                {extrasDone} of {shownExtras.length} done
              </span>
            ) : null}
          </h4>
          {shownExtras.length === 0 ? (
            <p className="muted">Nothing extra owed right now.</p>
          ) : (
            <ul className="cmd-checks">
              {shownExtras.map((extra) => (
                <li key={extra.id} className={`cmd-check ${extra.done ? "is-done" : ""}`}>
                  <label className="cmd-check-label">
                    <input
                      type="checkbox"
                      checked={extra.done}
                      disabled={!canEdit || busy}
                      onChange={() => void toggleExtra(extra)}
                    />
                    <span className="cmd-check-body">
                      <span className="cmd-check-title">{extra.title}</span>
                      <span className="cmd-check-meta">
                        {extra.kind === "automation" ? "Automation" : "Extra deliverable"}
                        {extra.done && extra.completedAt
                          ? `, done ${shortDay(extra.completedAt)}`
                          : ""}
                      </span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          {canEdit ? (
            <form
              className="cmd-mark-form"
              onSubmit={(e) => {
                e.preventDefault();
                void addExtra();
              }}
            >
              <select
                value={extraKind}
                aria-label="Kind of item"
                onChange={(e) =>
                  setExtraKind(e.target.value === "automation" ? "automation" : "deliverable")
                }
              >
                <option value="deliverable">Extra deliverable</option>
                <option value="automation">Automation</option>
              </select>
              <input
                type="text"
                value={extraTitle}
                maxLength={200}
                placeholder="Add something they are owed"
                aria-label="Name of the item"
                onChange={(e) => setExtraTitle(e.target.value)}
              />
              <button type="submit" className="btn btn-sm" disabled={busy || !extraTitle.trim()}>
                Add
              </button>
            </form>
          ) : null}
        </div>
      </section>
    );
  }

  if (clientKey) {
    const folder = openFolder;
    const rule =
      folder?.role === "next"
        ? MONTH_DESK_NEXT_MONTH_RULE
        : folder?.role === "current"
          ? MONTH_DESK_THIS_MONTH_RULE
          : "Filed by the month each campaign counts for.";
    return (
      <div className="cmd-desk">
        <div className="cmd-detail-head">
          <button type="button" className="btn btn-ghost btn-sm" onClick={closeClient}>
            All clients
          </button>
          {detail ? (
            <div className="cmd-detail-title">
              <ClientMark name={detail.name} logoUrl={detail.logoUrl} />
              <div>
                <h2 className="h2">
                  {detail.name}
                  {clientArchived ? <span className="archived-mark">Archived</span> : null}
                </h2>
                <p className="cmd-rule">
                  {MONTH_DESK_NEXT_MONTH_RULE}. {MONTH_DESK_THIS_MONTH_RULE}.
                </p>
                {detail.id && canSetTarget && !clientArchived ? (
                  <div className="cmd-logo-actions">
                    <input
                      ref={logoInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml,.png,.jpg,.jpeg,.webp,.gif,.svg"
                      hidden
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void uploadLogo(file);
                        e.target.value = "";
                      }}
                    />
                    <button
                      type="button"
                      disabled={savingLogo}
                      onClick={() => logoInputRef.current?.click()}
                    >
                      Upload logo
                    </button>
                    <button
                      type="button"
                      disabled={savingLogo}
                      title="Fetch the logo from the same domain Lifecycle uses and save it"
                      onClick={() => void refreshLogo()}
                    >
                      {savingLogo ? "Saving logo…" : "Refresh logo"}
                    </button>
                    {logoNote ? <span className="cmd-logo-note">{logoNote}</span> : null}
                  </div>
                ) : null}
              </div>
            </div>
          ) : (
            <h2 className="h2">Client</h2>
          )}
          {detail?.id && canArchive && !clientArchived ? (
            confirmArchive ? (
              <div className="cmd-archive-confirm" role="dialog" aria-label={`Archive ${detail.name}`}>
                <p>Archive {detail.name}? They drop out of active lists. Nothing is deleted.</p>
                <button type="button" className="btn btn-sm" disabled={archiving} onClick={() => void setArchived(detail.id!, true)}>
                  {archiving ? "Archiving…" : "Archive"}
                </button>
                <button type="button" className="btn btn-ghost btn-sm" disabled={archiving} onClick={() => setConfirmArchive(false)}>
                  Cancel
                </button>
              </div>
            ) : (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmArchive(true)}>
                Archive
              </button>
            )
          ) : null}
          {detail?.id && canSetTarget && !clientArchived ? (
            <label className="cmd-target">
              <span>Monthly deliverables</span>
              <input
                type="number"
                min={0}
                step={1}
                value={editingTarget ? targetDraft : String(detail.target || "")}
                placeholder="Set target"
                aria-label={`Monthly deliverables for ${detail.name}`}
                disabled={savingTarget}
                onFocus={() => {
                  setEditingTarget(true);
                  setTargetDraft(detail.target ? String(detail.target) : "");
                }}
                onChange={(e) => setTargetDraft(e.target.value)}
                onBlur={() => void saveTarget(targetDraft)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void saveTarget(targetDraft);
                  }
                }}
              />
            </label>
          ) : null}
          {detail?.id && canSetTarget && !clientArchived ? (
            <label className="cmd-target cmd-website">
              <span>Website</span>
              <input
                type="text"
                inputMode="url"
                value={editingWebsite ? websiteDraft : detail.website || ""}
                placeholder="example.com"
                aria-label={`Website for ${detail.name}`}
                disabled={savingWebsite}
                onFocus={() => {
                  setEditingWebsite(true);
                  setWebsiteDraft(detail.website || "");
                }}
                onChange={(e) => setWebsiteDraft(e.target.value)}
                onBlur={() => void saveWebsite(websiteDraft)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void saveWebsite(websiteDraft);
                  }
                }}
              />
            </label>
          ) : null}
        </div>

        {error ? <p className="error">{error}</p> : null}

        {!detail ? (
          <p className="muted">Loading…</p>
        ) : (
          <>
          {!clientArchived ? renderTracker(detail) : null}
          <div className="cmd-folders-layout">
            <div className="cmd-folders" aria-label="Months">
              <label className="cmd-jump">
                <span>Jump to month</span>
                <input
                  type="month"
                  value={folder?.period || detail.nextMonth.period}
                  aria-label="Jump to a month"
                  onChange={(e) => {
                    if (isValidPeriod(e.target.value)) openMonth(e.target.value);
                  }}
                />
              </label>
              {detail.months.map((item) => {
                const open = folder?.period === item.period;
                const fraction =
                  item.role === "next" || item.role === "current"
                    ? deliverableText(item.done, detail.target)
                    : `${item.campaignCount}`;
                return (
                  <button
                    key={item.period}
                    type="button"
                    className={`cmd-folder ${item.role === "next" ? "is-next" : ""} ${open ? "is-open" : ""}`}
                    aria-pressed={open}
                    onClick={() => openMonth(item.period)}
                  >
                    <span className="cmd-folder-name">{item.label}</span>
                    <span className="cmd-folder-role">
                      {item.role === "next"
                        ? "Next month"
                        : item.role === "current"
                          ? "This month"
                          : item.role === "later"
                            ? "Later"
                            : "Past"}
                    </span>
                    <span className="cmd-folder-count">{fraction}</span>
                    {item.needsApproval > 0 ? (
                      <span className="cmd-warn">
                        Needs approval by the 1st · {item.needsApproval}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>

            <section className="cmd-month" aria-label={folder ? folder.label : "Month"}>
              {folder ? (
                <>
                  <header className="cmd-month-head">
                    <div>
                      <p className="eyebrow">
                        {folder.role === "next" ? "Next month" : folder.role === "current" ? "This month" : folder.label}
                      </p>
                      <h3 className="h2">{folder.label}</h3>
                    </div>
                    <p className="cmd-rule">{rule}</p>
                  </header>
                  {folder.needsApproval > 0 ? (
                    <p className="cmd-warn cmd-warn-block">
                      Needs approval by the 1st · {folder.needsApproval} not yet sent for
                      internal approval
                    </p>
                  ) : null}
                  {folder.campaigns.length === 0 ? (
                    <p className="muted">No campaigns count for {folder.label}.</p>
                  ) : (
                    <ul className="cmd-campaigns">
                      {folder.campaigns.map((campaign) => (
                        <li key={campaign.emailId ? `${campaign.id}:${campaign.emailId}` : campaign.id}>
                          <Link href={`/admin/campaigns/${campaign.id}`} className="cmd-campaign">
                            <span className="cmd-campaign-title">{campaign.title}</span>
                            <StatusBadge
                              status={campaign.status}
                              approvedChannel={campaign.approved_channel}
                            />
                            <span className="cmd-campaign-send">
                              {campaign.sendAt
                                ? formatPacificSend(campaign.sendAt)
                                : "Not scheduled"}
                            </span>
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              ) : (
                <p className="muted">Pick a month.</p>
              )}
            </section>
          </div>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="cmd-desk">
      <div className="cmd-bar">
        <label className="clist-field clist-search">
          <span>Search</span>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Client name"
            aria-label="Search clients"
          />
        </label>
        <label className="clist-field">
          <span>Owner</span>
          <OwnerFilter
            mode="filter"
            value={ownerFilter}
            ariaLabel="Filter by owner"
            onChange={setOwnerFilter}
          />
        </label>
        <label className="clist-field">
          <span>Show</span>
          <select
            className="campaign-filter-select"
            aria-label="Show clients"
            value={listing}
            onChange={(e) => {
              const next = e.target.value;
              setListing(
                next === "name" || next === "archived" ? next : "attention"
              );
              setConfirmUnarchiveId("");
            }}
          >
            <option value="attention">Needs attention first</option>
            <option value="name">Name</option>
            {canArchive ? <option value="archived">Archived</option> : null}
          </select>
        </label>
      </div>
      <p className="cmd-legend">
        {MONTH_DESK_THIS_MONTH_RULE}. {MONTH_DESK_NEXT_MONTH_RULE}.
      </p>

      {error ? <p className="error">{error}</p> : null}
      {actionError && !clientKey ? <p className="error">{actionError}</p> : null}
      {loading ? (
        <p className="muted">Loading…</p>
      ) : visibleCards.length === 0 ? (
        <p className="lh-empty">
          {listing === "archived" ? "No archived clients." : "No clients match."}
        </p>
      ) : (
        <div className="snap-pick-grid">
          {visibleCards.map((card) => {
            return (
              <article key={card.key} className="snap-pick-card lh-pick-card cmd-card">
                <div
                  role="button"
                  tabIndex={0}
                  className="cmd-open"
                  onClick={() => openClient(card.key)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      openClient(card.key);
                    }
                  }}
                >
                  <div className="snap-pick-card-head">
                    <ClientMark name={card.name} logoUrl={card.logoUrl} />
                    <div className="snap-pick-card-title">
                      <h3>{card.name}</h3>
                      <OwnerChip slug={card.emailOwner || ""} />
                    </div>
                  </div>
                  <ProgressFigure
                    kicker="Next Month"
                    done={card.nextMonth.done}
                    target={card.nextMonth.target}
                    tone={card.nextMonth.tone}
                    rule={MONTH_DESK_NEXT_MONTH_RULE}
                    prominent
                  />
                  <ProgressFigure
                    kicker="This Month"
                    done={card.thisMonth.done}
                    target={card.thisMonth.target}
                    tone={card.thisMonth.tone}
                    rule={MONTH_DESK_THIS_MONTH_RULE}
                  />
                  {card.nextMonth.statuses.length > 0 ? (
                    <p className="cmd-statuses">
                      {card.nextMonth.statuses.map((status) => (
                        <span key={status.value}>
                          {status.count} {status.label}
                        </span>
                      ))}
                    </p>
                  ) : (
                    <p className="cmd-statuses cmd-statuses-empty">Nothing filed for next month</p>
                  )}
                  {card.nextMonth.needsApproval > 0 ? (
                    <p className="cmd-warn">
                      Needs approval by the 1st · {card.nextMonth.needsApproval}
                    </p>
                  ) : null}
                </div>
                {listing === "archived" && canArchive && card.id ? (
                  <div className="snap-pick-card-foot">
                    {confirmUnarchiveId === card.id ? (
                      <div className="cmd-archive-confirm">
                        <p>Unarchive {card.name}?</p>
                        <button
                          type="button"
                          className="cmd-set-target"
                          disabled={archiving}
                          onClick={() => void setArchived(card.id!, false)}
                        >
                          {archiving ? "Restoring…" : "Unarchive"}
                        </button>
                        <button
                          type="button"
                          className="cmd-set-target"
                          disabled={archiving}
                          onClick={() => setConfirmUnarchiveId("")}
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="cmd-set-target"
                        onClick={() => setConfirmUnarchiveId(card.id!)}
                      >
                        Unarchive
                      </button>
                    )}
                  </div>
                ) : null}
                {listing !== "archived" &&
                canMarkDone &&
                card.id &&
                card.target > 0 &&
                card.thisMonth.done < card.target ? (
                  <div className="snap-pick-card-foot cmd-card-foot">
                    {markKey === card.key ? (
                      <form
                        className="cmd-mark-form"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void markEmailDone(card.id!, card.key);
                        }}
                      >
                        <input
                          type="text"
                          autoFocus
                          value={markTitle}
                          maxLength={200}
                          placeholder="What went out? (optional)"
                          aria-label={`Name of the email that went out for ${card.name}`}
                          onChange={(e) => setMarkTitle(e.target.value)}
                        />
                        <button type="submit" className="cmd-set-target" disabled={busy}>
                          {busy ? "Saving…" : "Mark done"}
                        </button>
                        <button
                          type="button"
                          className="cmd-set-target"
                          onClick={() => setMarkKey("")}
                        >
                          Cancel
                        </button>
                      </form>
                    ) : (
                      <button
                        type="button"
                        className="cmd-set-target"
                        onClick={() => {
                          setMarkKey(card.key);
                          setMarkTitle("");
                        }}
                      >
                        Mark one done
                      </button>
                    )}
                  </div>
                ) : null}
                {listing !== "archived" && canSetTarget && card.id && card.target <= 0 ? (
                  <div className="snap-pick-card-foot">
                    {cardTargetKey === card.key ? (
                      <form
                        className="cmd-target-form"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void saveCardTarget(card);
                        }}
                      >
                        <input
                          type="number"
                          min={0}
                          step={1}
                          autoFocus
                          aria-label={`Monthly deliverables for ${card.name}`}
                          value={cardTargetDraft}
                          disabled={savingTarget}
                          onChange={(e) => setCardTargetDraft(e.target.value)}
                        />
                        <button type="submit" className="cmd-set-target" disabled={savingTarget}>
                          Save
                        </button>
                      </form>
                    ) : (
                      <button
                        type="button"
                        className="cmd-set-target"
                        onClick={() => {
                          setCardTargetKey(card.key);
                          setCardTargetDraft("");
                        }}
                      >
                        Set target
                      </button>
                    )}
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
