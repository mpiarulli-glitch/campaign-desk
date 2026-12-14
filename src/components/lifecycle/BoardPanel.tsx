"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { StatusBadge } from "@/components/StatusBadge";
// The month in the header and the server's idea of "this month" have to be the
// same month, so the period helpers are shared rather than written twice.
import { currentPeriod, periodLabel, shiftPeriod } from "@/lib/period";
import { EMAIL_PLATFORMS, type EmailPlatform } from "@/lib/email-launch";
import { FollowUpButton } from "./FollowUpButton";
import { OwnerChip, OwnerFilter } from "@/components/EmailOwner";
import { matchesOwnerFilter } from "@/lib/email-owner";
import type { BoardCard, BoardColumn, ClientRef } from "./types";

/** Where cards wait before anyone picks them up. Not part of the pipeline. */
const TRIAGE = "triage";

interface CardHandlers {
  columns: BoardColumn[];
  isOpen: boolean;
  dragging: boolean;
  onToggle: (id: string) => void;
  onMove: (id: string, columnKey: string) => void;
  onQuota: (id: string, quota: number) => void;
  onRemove: (card: BoardCard) => void;
  onFollowedUp: (cardId: string) => void;
  onFollowError: (error: string) => void;
  onLogCampaign: (
    id: string,
    input: { title: string; sentOn?: string; status: "sent" | "approved" }
  ) => Promise<void>;
  onAssignCampaign: (
    id: string,
    campaignId: string,
    assign: boolean,
    period?: string
  ) => Promise<void>;
  onDragStart: (id: string) => void;
  onDragEnd: () => void;
}

/**
 * A card is its client, a count against contract, and the campaigns that
 * actually went out for approval this month. The stage picker and contracted
 * volume live behind the header toggle; a column can hold fifty of these, and
 * showing form fields on every one is unreadable.
 */
function Card({ card, ...h }: { card: BoardCard } & CardHandlers) {
  const pct = card.quota > 0 ? Math.min(100, (card.delivered / card.quota) * 100) : 0;
  const state =
    card.quota === 0 ? "none" : card.delivered >= card.quota ? "met" : "open";
  const suggestHint =
    card.suggestedColumnKey !== card.columnKey
      ? h.columns.find((c) => c.key === card.suggestedColumnKey)?.label
      : null;
  const [logTitle, setLogTitle] = useState("");
  const [logDate, setLogDate] = useState("");
  const [logStatus, setLogStatus] = useState<"sent" | "approved">("sent");
  const [logging, setLogging] = useState(false);
  const [logError, setLogError] = useState("");
  const [elsewhere, setElsewhere] = useState<
    Array<{ id: string; title: string; createdPeriod: string; emailCount: number; smsCount: number }>
  >([]);
  const [assignId, setAssignId] = useState("");
  const [assigning, setAssigning] = useState(false);

  useEffect(() => {
    if (!h.isOpen) return;
    let cancelled = false;
    void fetch(`/api/lifecycle/board/cards/${card.id}/campaigns`)
      .then((res) => (res.ok ? res.json() : { campaigns: [] }))
      .then((data) => {
        if (!cancelled) setElsewhere(data.campaigns || []);
      })
      .catch(() => {
        if (!cancelled) setElsewhere([]);
      });
    return () => {
      cancelled = true;
    };
  }, [h.isOpen, card.id, card.campaigns.length]);

  async function submitLog(e: React.FormEvent) {
    e.preventDefault();
    const title = logTitle.trim();
    if (!title) {
      setLogError("Add a title.");
      return;
    }
    setLogging(true);
    setLogError("");
    try {
      await h.onLogCampaign(card.id, {
        title,
        sentOn: logDate || undefined,
        status: logStatus,
      });
      setLogTitle("");
      setLogDate("");
      setLogStatus("sent");
    } catch (err) {
      setLogError(err instanceof Error ? err.message : "Could not log that campaign.");
    } finally {
      setLogging(false);
    }
  }

  return (
    <div
      className={`hud-board-card ${h.dragging ? "dragging" : ""} ${h.isOpen ? "open" : ""}`}
      draggable
      onDragStart={(e) => {
        const t = e.target as HTMLElement | null;
        if (t?.closest("input, select, textarea, button, a, form")) {
          e.preventDefault();
          return;
        }
        e.dataTransfer.setData("text/plain", card.id);
        h.onDragStart(card.id);
      }}
      onDragEnd={h.onDragEnd}
    >
      <div className="hud-board-card-head">
        <button
          type="button"
          className="hud-board-card-title"
          onClick={() => h.onToggle(card.id)}
          aria-expanded={h.isOpen}
        >
          <b>{card.clientName}</b>
        </button>
        <OwnerChip slug={card.emailOwner || ""} compact />
        <span className={`hud-board-count is-${state}`}>
          {card.quota > 0 ? `${card.delivered}/${card.quota}` : card.delivered || "—"}
        </span>
        <button
          type="button"
          className="hud-board-dismiss"
          onClick={() => h.onRemove(card)}
          title={`Remove ${card.clientName} from this month and every month after`}
          aria-label={`Remove ${card.clientName} from this month and every month after`}
        >
          ×
        </button>
      </div>

      {card.quota > 0 ? (
        <div className={`hud-progress is-${state}`}>
          <div className="hud-progress-fill" style={{ width: `${pct}%` }} />
        </div>
      ) : null}

      {card.campaigns.length > 0 ? (
        <div className="hud-board-chip-row">
          {card.campaigns.map((camp) => {
            const parts = [
              camp.emailCount > 0
                ? `${camp.emailCount} email${camp.emailCount === 1 ? "" : "s"}`
                : "",
              camp.smsCount > 0 ? `${camp.smsCount} SMS` : "",
            ].filter(Boolean);
            return (
              <span key={camp.id} className="hud-board-camp-wrap">
              <Link
                href={`/admin/campaigns/${camp.id}`}
                className="hud-board-camp-chip"
                title={`${camp.title} — ${parts.join(" + ")}`}
              >
                <StatusBadge
                  status={camp.status}
                  approvedChannel={camp.approvedChannel}
                />
                <span>{camp.title}</span>
                {camp.isAutomation ? (
                  <em className="hud-board-camp-sms">Auto</em>
                ) : null}
                {camp.smsCount > 0 ? (
                  <em className="hud-board-camp-sms">SMS</em>
                ) : null}
                {camp.loggedOffApp ? (
                  <em className="hud-board-camp-off">Off-app</em>
                ) : null}
                {camp.pinned ? (
                  <em className="hud-board-camp-off">Pinned</em>
                ) : null}
                {camp.emailCount > 1 ? (
                  <em className="hud-board-camp-n">×{camp.emailCount}</em>
                ) : null}
              </Link>
              {(card.columnKey === "sent_for_approval" ||
                card.columnKey === "follow_up_sent") &&
              camp.hasCard ? (
                <FollowUpButton
                  campaignId={camp.id}
                  className="hud-btn hud-btn-quiet"
                  onDone={() => h.onFollowedUp(card.id)}
                  onError={h.onFollowError}
                />
              ) : null}
              {camp.pinned ? (
                <button
                  type="button"
                  className="hud-btn hud-btn-quiet"
                  title="Count this on the month it was created"
                  onClick={() => void h.onAssignCampaign(card.id, camp.id, false)}
                >
                  Unpin
                </button>
              ) : (
                <button
                  type="button"
                  className="hud-btn hud-btn-quiet"
                  title={`Count this toward ${periodLabel(shiftPeriod(card.period, 1))}`}
                  onClick={() =>
                    void h.onAssignCampaign(
                      card.id,
                      camp.id,
                      true,
                      shiftPeriod(card.period, 1)
                    )
                  }
                >
                  Count for {periodLabel(shiftPeriod(card.period, 1))}
                </button>
              )}
              </span>
            );
          })}
        </div>
      ) : (
        <p className="hud-board-nocamp">None</p>
      )}

      {h.isOpen ? (
        <div className="hud-board-card-edit">
          <label className="hud-board-field">
            <span>Stage</span>
            <select
              value={card.columnKey}
              onChange={(e) => h.onMove(card.id, e.target.value)}
            >
              {h.columns.map((c) => (
                <option key={c.key} value={c.key}>{c.label}</option>
              ))}
            </select>
          </label>

          <label className="hud-board-field">
            <span>Contracted /mo</span>
            <input
              type="number"
              min={0}
              max={99}
              defaultValue={card.quota || ""}
              placeholder="0"
              onBlur={(e) => {
                const next = Number(e.target.value || 0);
                if (next !== card.quota) h.onQuota(card.id, next);
              }}
            />
          </label>

          {suggestHint ? (
            <button
              className="hud-link"
              title="Suggested from this month's campaign statuses"
              onClick={() => h.onMove(card.id, card.suggestedColumnKey)}
            >
              Move to {suggestHint}
            </button>
          ) : null}

          <form className="hud-board-log" onSubmit={(e) => void submitLog(e)}>
            <span className="hud-board-log-label">Log campaign</span>
            <input
              type="text"
              value={logTitle}
              onChange={(e) => setLogTitle(e.target.value)}
              placeholder="Title"
              aria-label="Campaign title"
            />
            <div className="hud-board-log-row">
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
              <button className="hud-btn hud-btn-quiet" type="submit" disabled={logging}>
                {logging ? "Saving" : "Log"}
              </button>
            </div>
            {logError ? <p className="hud-err">{logError}</p> : null}
          </form>

          <form
            className="hud-board-log"
            onSubmit={(e) => {
              e.preventDefault();
              if (!assignId) return;
              setAssigning(true);
              void h
                .onAssignCampaign(card.id, assignId, true)
                .then(() => setAssignId(""))
                .finally(() => setAssigning(false));
            }}
          >
            <span className="hud-board-log-label">Already sent</span>
            {elsewhere.length > 0 ? (
              <div className="hud-board-log-row">
                <select
                  value={assignId}
                  onChange={(e) => setAssignId(e.target.value)}
                  aria-label="Campaign already sent"
                >
                  <option value="">Count toward this month…</option>
                  {elsewhere.map((c) => {
                    const bits = [
                      c.emailCount > 0
                        ? `${c.emailCount} email${c.emailCount === 1 ? "" : "s"}`
                        : "",
                      c.smsCount > 0 ? `${c.smsCount} SMS` : "",
                    ].filter(Boolean);
                    return (
                      <option key={c.id} value={c.id}>
                        {c.title} · {periodLabel(c.createdPeriod)}
                        {bits.length ? ` · ${bits.join(", ")}` : ""}
                      </option>
                    );
                  })}
                </select>
                <button className="hud-btn hud-btn-quiet" type="submit" disabled={assigning || !assignId}>
                  {assigning ? "Saving" : "Count"}
                </button>
              </div>
            ) : (
              <p className="hud-board-nocamp">No other sent campaigns nearby.</p>
            )}
          </form>
        </div>
      ) : null}
    </div>
  );
}

export function BoardPanel({ clients }: { clients: ClientRef[] }) {
  const [period, setPeriod] = useState(currentPeriod);
  const [columns, setColumns] = useState<BoardColumn[]>([]);
  const [cards, setCards] = useState<BoardCard[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverCol, setDragOverCol] = useState<string | null>(null);
  const [addingClientId, setAddingClientId] = useState("");
  const [addingMode, setAddingMode] = useState<"launch" | "automations">("launch");
  const [addingLaunchDate, setAddingLaunchDate] = useState("");
  const [addingPlatform, setAddingPlatform] = useState<EmailPlatform | "">("");
  const [openCards, setOpenCards] = useState<Set<string>>(new Set());
  const [triageOpen, setTriageOpen] = useState(true);
  const [search, setSearch] = useState("");
  const [ownerFilter, setOwnerFilter] = useState("all");

  const toggleCard = useCallback((id: string) => {
    setOpenCards((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const load = useCallback(async (p: string) => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch(`/api/lifecycle/board?period=${p}`);
      if (!res.ok) {
        setError("Could not load the board.");
        return;
      }
      const data = await res.json();
      setColumns(data.columns || []);
      setCards(data.cards || []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(period);
  }, [period, load]);

  // Pipeline columns sit to the right of triage in the same horizontal
  // scroller, so the page never has to scroll down to reach a stage.
  const pipelineColumns = useMemo(
    () => columns.filter((c) => c.key !== TRIAGE),
    [columns]
  );

  const visibleCards = useMemo(
    () => cards.filter((card) => matchesOwnerFilter(card.emailOwner || "", ownerFilter)),
    [cards, ownerFilter]
  );

  const cardsByColumn = useMemo(() => {
    const map = new Map<string, BoardCard[]>();
    for (const c of visibleCards) {
      const list = map.get(c.columnKey) ?? [];
      list.push(c);
      map.set(c.columnKey, list);
    }
    return map;
  }, [visibleCards]);

  const triageCards = useMemo(() => {
    const all = cardsByColumn.get(TRIAGE) ?? [];
    const q = search.trim().toLowerCase();
    return q ? all.filter((c) => c.clientName.toLowerCase().includes(q)) : all;
  }, [cardsByColumn, search]);

  const totals = useMemo(() => {
    const quota = visibleCards.reduce((n, c) => n + c.quota, 0);
    const delivered = visibleCards.reduce((n, c) => n + c.delivered, 0);
    const inPlay = visibleCards.filter((c) => c.columnKey !== TRIAGE).length;
    return { quota, delivered, inPlay };
  }, [visibleCards]);

  const availableClients = useMemo(() => {
    const carded = new Set(cards.map((c) => c.clientId));
    return clients.filter((c) => !carded.has(c.id)).sort((a, b) => a.name.localeCompare(b.name));
  }, [clients, cards]);

  const moveCard = useCallback(
    async (cardId: string, columnKey: string) => {
      setCards((prev) =>
        prev.map((c) =>
          c.id === cardId ? { ...c, columnKey: columnKey as BoardCard["columnKey"] } : c
        )
      );
      const res = await fetch(`/api/lifecycle/board/cards/${cardId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ columnKey }),
      });
      if (!res.ok) void load(period);
    },
    [load, period]
  );

  // The quota is a client-level contract term, so every card for that client
  // (this month and any other) updates together.
  const saveQuota = useCallback(
    async (cardId: string, quota: number) => {
      let clientId: string | null = null;
      setCards((prev) => {
        clientId = prev.find((c) => c.id === cardId)?.clientId ?? null;
        return prev.map((c) => (c.clientId === clientId ? { ...c, quota } : c));
      });
      const res = await fetch(`/api/lifecycle/board/cards/${cardId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ quota }),
      });
      if (!res.ok) void load(period);
    },
    [load, period]
  );

  const logCampaign = useCallback(
    async (
      cardId: string,
      input: { title: string; sentOn?: string; status: "sent" | "approved" }
    ) => {
      const res = await fetch(`/api/lifecycle/board/cards/${cardId}/campaigns`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(
          typeof data.error === "string" ? data.error : "Could not log that campaign."
        );
      }
      if (data.card) {
        setCards((prev) => prev.map((c) => (c.id === data.card.id ? data.card : c)));
      } else {
        void load(period);
      }
    },
    [load, period]
  );

  const assignCampaign = useCallback(
    async (cardId: string, campaignId: string, assign: boolean, targetPeriod?: string) => {
      const res = await fetch(`/api/lifecycle/board/cards/${cardId}/campaigns`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ campaignId, assign, period: targetPeriod }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(typeof data.error === "string" ? data.error : "Could not update that campaign.");
        return;
      }
      if (data.card) {
        setCards((prev) => prev.map((c) => (c.id === data.card.id ? data.card : c)));
      } else {
        void load(period);
      }
    },
    [load, period]
  );

  // Removing dismisses the card rather than deleting it, so the board's
  // per-client re-seed cannot bring it back on the next load. It also carries
  // into every later month, which past months never see.
  const removeCard = useCallback(async (card: BoardCard) => {
    setCards((prev) => prev.filter((c) => c.id !== card.id));
    const res = await fetch(`/api/lifecycle/board/cards/${card.id}`, { method: "DELETE" });
    if (!res.ok) void load(period);
  }, [load, period]);

  async function addCard() {
    if (!addingClientId) return;
    if (addingMode === "launch" && (!addingLaunchDate || !addingPlatform)) return;
    const wanted = addingClientId;
    setError("");
    const res = await fetch("/api/lifecycle/board", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        addingMode === "automations"
          ? { clientId: wanted, period, mode: "automations" }
          : {
              clientId: wanted,
              period,
              mode: "launch",
              launchDate: addingLaunchDate,
              platform: addingPlatform,
            }
      ),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error || "Could not add that client to the board.");
      return;
    }
    const data = await res.json();
    setAddingClientId("");
    setAddingLaunchDate("");
    setAddingPlatform("");
    setCards(data.cards || []);
    if (!(data.cards || []).some((c: BoardCard) => c.clientId === wanted)) {
      setError("That client could not be added. Reload and try again.");
    }
  }

  function handlersFor(card: BoardCard): CardHandlers {
    return {
      columns,
      isOpen: openCards.has(card.id),
      dragging: draggingId === card.id,
      onToggle: toggleCard,
      onMove: (id, key) => void moveCard(id, key),
      onQuota: (id, q) => void saveQuota(id, q),
      onLogCampaign: logCampaign,
      onAssignCampaign: assignCampaign,
      onRemove: (c) => void removeCard(c),
      onFollowedUp: (cardId) => {
        setError("");
        setCards((prev) =>
          prev.map((c) =>
            c.id === cardId && c.columnKey === "sent_for_approval"
              ? { ...c, columnKey: "follow_up_sent" }
              : c
          )
        );
      },
      onFollowError: (msg) => setError(msg),
      onDragStart: setDraggingId,
      onDragEnd: () => setDraggingId(null),
    };
  }

  function dropProps(key: string) {
    return {
      onDragOver: (e: React.DragEvent) => {
        e.preventDefault();
        setDragOverCol(key);
      },
      onDragLeave: () => setDragOverCol((cur) => (cur === key ? null : cur)),
      onDrop: (e: React.DragEvent) => {
        e.preventDefault();
        const id = e.dataTransfer.getData("text/plain");
        setDragOverCol(null);
        setDraggingId(null);
        if (id) void moveCard(id, key);
      },
    };
  }

  return (
    <div className="hud-board-fill">
      <div className="hud-board-toolbar">
        <div className="hud-board-month">
          <button className="hud-btn hud-btn-quiet" onClick={() => setPeriod((p) => shiftPeriod(p, -1))}>
            ‹
          </button>
          <h2 className="hud-panel-title" style={{ minWidth: 160, textAlign: "center" }}>
            {periodLabel(period)}
          </h2>
          <button className="hud-btn hud-btn-quiet" onClick={() => setPeriod((p) => shiftPeriod(p, 1))}>
            ›
          </button>
          <OwnerFilter
            mode="filter"
            value={ownerFilter}
            ariaLabel="Filter by owner"
            onChange={setOwnerFilter}
          />
          {period !== currentPeriod() ? (
            <button className="hud-link" onClick={() => setPeriod(currentPeriod())}>
              This month
            </button>
          ) : null}
        </div>

        {/* Every active client is seeded onto the board automatically, so this
            only has anything to offer once someone has been removed, or for a
            client the sweep skips. Saying so beats an empty dropdown. */}
        <div className="hud-board-add">
          {availableClients.length === 0 ? (
            <span className="hud-board-add-none">Every client is already on the board</span>
          ) : (
            <>
              <select
                value={addingMode}
                onChange={(e) =>
                  setAddingMode(e.target.value === "automations" ? "automations" : "launch")
                }
                aria-label="Add mode"
              >
                <option value="launch">Campaign launch</option>
                <option value="automations">Automations only</option>
              </select>
              <select
                value={addingClientId}
                onChange={(e) => setAddingClientId(e.target.value)}
              >
                <option value="">Add a client…</option>
                {availableClients.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
              {addingMode === "launch" ? (
                <>
                  <input
                    type="date"
                    value={addingLaunchDate}
                    onChange={(e) => setAddingLaunchDate(e.target.value)}
                    aria-label="Launch date"
                    required
                  />
                  <select
                    value={addingPlatform}
                    onChange={(e) => setAddingPlatform((e.target.value as EmailPlatform) || "")}
                    aria-label="Platform"
                    required
                  >
                    <option value="">Platform…</option>
                    {EMAIL_PLATFORMS.map((p) => (
                      <option key={p.slug} value={p.slug}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </>
              ) : null}
              <button
                className="hud-btn"
                disabled={
                  !addingClientId ||
                  (addingMode === "launch" && (!addingLaunchDate || !addingPlatform))
                }
                onClick={addCard}
              >
                Add
              </button>
            </>
          )}
        </div>
      </div>

      {error ? <p className="hud-err">{error}</p> : null}

      {!loading && cards.length > 0 ? (
        <div className="hud-board-summary">
          <span>
            <b>
              {totals.delivered}/{totals.quota}
            </b>{" "}
            emails sent for client approval against contract
          </span>
          <span>
            <b>{totals.inPlay}</b> in the pipeline
          </span>
        </div>
      ) : null}

      {loading ? (
        <p className="hud-empty">Loading the board…</p>
      ) : cards.length === 0 ? (
        <p className="hud-empty">No clients on the board yet. Add one above.</p>
      ) : (
        <>
          <div
            className={`hud-triage ${triageOpen ? "open" : ""} ${
              dragOverCol === TRIAGE ? "drag-over" : ""
            }`}
            {...dropProps(TRIAGE)}
          >
            <div className="hud-triage-head">
              <button
                type="button"
                className="hud-triage-toggle"
                onClick={() => setTriageOpen((v) => !v)}
                aria-expanded={triageOpen}
              >
                <span className="hud-triage-chevron">{triageOpen ? "▾" : "▸"}</span>
                Triage
                <span className="hud-board-col-count">
                  {cardsByColumn.get(TRIAGE)?.length ?? 0}
                </span>
              </button>
              {triageOpen ? (
                <input
                  className="hud-triage-search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Find a client…"
                />
              ) : null}
              <span className="hud-triage-hint">Drag one into a stage to start work</span>
            </div>
          </div>

          <div className="hud-board-workspace">
            {triageOpen ? (
              triageCards.length === 0 ? (
                <p className="hud-empty hud-triage-empty">
                  {search ? "No client matches that." : "Triage is clear."}
                </p>
              ) : (
                <div className="hud-triage-grid" {...dropProps(TRIAGE)}>
                  {triageCards.map((card) => (
                    <Card key={card.id} card={card} {...handlersFor(card)} />
                  ))}
                </div>
              )
            ) : null}

            <div className="hud-board-cols">
              {pipelineColumns.map((col) => {
                const colCards = cardsByColumn.get(col.key) ?? [];
                return (
                  <div
                    key={col.key}
                    className={`hud-board-col ${dragOverCol === col.key ? "drag-over" : ""}`}
                    {...dropProps(col.key)}
                  >
                    <div className="hud-board-col-head">
                      <span>{col.label}</span>
                      <span className="hud-board-col-count">{colCards.length}</span>
                    </div>

                    {colCards.length === 0 ? (
                      <div className="hud-board-empty-col">Drop a card here</div>
                    ) : (
                      colCards.map((card) => (
                        <Card key={card.id} card={card} {...handlersFor(card)} />
                      ))
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
