"use client";

import Link from "next/link";
import { SECTIONS, clientPage, clientSection, type ClientSection } from "@/lib/client-sections";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { EmailPreview } from "@/components/EmailPreview";
import { OwnerChip } from "@/components/EmailOwner";
import { BrandGuide, DocSection, type DeskBrand, type DeskDoc } from "./ClientDeskDocs";
import { shiftPeriod } from "@/lib/period";

type Desk = {
  client: { id: string; name: string; emailOwner: string; logoUrl: string | null };
  period: string;
  periodLabel: string;
  strategy: DeskDoc[];
  questionnaire: {
    docs: DeskDoc[];
    onboardingCompletedAt: string | null;
  };
  brand: DeskBrand;
  deliverables: {
    quota: number;
    delivered: number;
    items: Array<{
      key: string;
      title: string;
      statusLabel: string;
      met: boolean;
      href: string;
    }>;
    extras: Array<{ id: string; title: string; status: "open" | "done" }>;
  };
  designs: Array<{
    id: string;
    title: string;
    campaignTitle: string;
    kind: string;
    statusLabel: string;
    hasPreview: boolean;
    html: string;
  }>;
  inspiration: Array<{ id: string; kind: string; href: string; note: string; image: boolean }>;
};

type Preview = {
  title: string;
  kind: string;
  html: string;
  interactive: boolean;
  href: string;
  loading: boolean;
};

function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[words.length - 1][0]).toUpperCase();
}

function when(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function Mark({ name, logoUrl, large = false }: { name: string; logoUrl: string | null; large?: boolean }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [logoUrl]);
  const className = `edh-logo${large ? " cdk-logo-lg" : ""}`;
  if (logoUrl && !failed) {
    return (
      <span className={className}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={logoUrl} alt="" onError={() => setFailed(true)} />
      </span>
    );
  }
  return (
    <span className={`${className} is-initials`} aria-hidden="true">
      {initials(name)}
    </span>
  );
}

function thumbDocument(html: string): string {
  const trimmed = html.trim();
  if (/^<!doctype html/i.test(trimmed) || /^<html[\s>]/i.test(trimmed)) return trimmed;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#fff}</style></head><body>${trimmed}</body></html>`;
}

const EMAIL_WIDTH = 600;

function DesignThumb({ html }: { html: string }) {
  const frame = useRef<HTMLSpanElement>(null);
  const [scale, setScale] = useState(0.36);
  useLayoutEffect(() => {
    const el = frame.current;
    if (!el) return;
    const apply = () => {
      const width = el.clientWidth;
      if (width > 0) setScale(width / EMAIL_WIDTH);
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <span className="cdk-thumb" ref={frame} aria-hidden="true">
      <iframe
        title=""
        srcDoc={thumbDocument(html)}
        loading="eager"
        tabIndex={-1}
        style={{ transform: `scale(${scale})` }}
      />
    </span>
  );
}

export function ClientDesk({
  clientId,
  initialPeriod,
  active,
}: {
  active: ClientSection;
  clientId: string;
  initialPeriod: string;
}) {
  const [desk, setDesk] = useState<Desk | null>(null);
  const [loading, setLoading] = useState(true);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);

  const load = useCallback(
    async (period = initialPeriod) => {
      const q = period ? `?period=${encodeURIComponent(period)}` : "";
      const res = await fetch(`/api/lifecycle/clients/${clientId}${q}`);
      if (res.status === 404) {
        setMissing(true);
        setLoading(false);
        return;
      }
      if (!res.ok) {
        setError("Could not load this client.");
        setLoading(false);
        return;
      }
      setDesk((await res.json()) as Desk);
      setError("");
      setLoading(false);
    },
    [clientId, initialPeriod]
  );

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!desk) return;
    const previous = document.title;
    document.title = `${clientSection(active)?.label} · ${desk.client.name} · Email Department Hub`;
    return () => {
      document.title = previous;
    };
  }, [desk, active]);

  useEffect(() => {
    if (!preview) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setPreview(null);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [preview]);

  function shiftMonth(delta: number) {
    if (!desk) return;
    const next = shiftPeriod(desk.period, delta);
    const url = new URL(window.location.href);
    url.searchParams.set("period", next);
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
    void load(next);
  }

  async function uploadLogo(file: File) {
    if (file.size > 2 * 1024 * 1024) {
      setError("Logo must be 2 MB or smaller.");
      return;
    }
    const body = new FormData();
    body.append("logo", file);
    const res = await fetch(`/api/revenue/clients/${clientId}/logo`, { method: "POST", body });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      setError(data.error || "Could not upload that logo.");
      return;
    }
    await load(desk?.period || "");
  }

  async function openDesign(item: Desk["designs"][number]) {
    setPreview({
      title: item.title,
      kind: item.kind,
      html: "",
      interactive: false,
      href: `/admin/campaigns`,
      loading: true,
    });
    const res = await fetch(`/api/lifecycle/clients/${clientId}/designs/${item.id}`);
    const data = (await res.json().catch(() => ({}))) as Preview & { error?: string };
    if (!res.ok) {
      setPreview(null);
      setError(data.error || "Could not open that preview.");
      return;
    }
    setPreview({
      title: data.title || item.title,
      kind: data.kind || item.kind,
      html: data.html || "",
      interactive: Boolean(data.interactive),
      href: data.href || `/admin/campaigns`,
      loading: false,
    });
  }

  if (loading) return <p className="lh-empty">Loading…</p>;
  if (missing) return <p className="lh-empty">That client is not on Campaign Desk.</p>;
  if (!desk) return <p className="lh-empty">{error || "Could not load this client."}</p>;

  const count =
    desk.deliverables.quota > 0
      ? `${desk.deliverables.delivered} of ${desk.deliverables.quota}`
      : "";

  return (
    <div className="cdk">
      <header className="cdk-bar">
        <Link href="/admin/lifecycle" className="cdk-back">
          ← Hub
        </Link>
        <Mark name={desk.client.name} logoUrl={desk.client.logoUrl} />
        <h1>{desk.client.name}</h1>
        <OwnerChip slug={desk.client.emailOwner || ""} />
      </header>

      {active !== "deliverables" && (
        <Link href={clientPage(clientId, "deliverables", desk.period)} className="cdk-summary">
          <span>{desk.periodLabel} deliverables</span>
          <strong>{count ? `${count} delivered` : "No quota"}</strong>
          <span>View campaigns →</span>
        </Link>
      )}
      <nav className="cdk-nav" aria-label="Client sections">
        {SECTIONS.map(section => (
          <Link key={section.id} href={clientPage(clientId, section.id, desk.period)}
            aria-current={active === section.id ? "page" : undefined}>
            {section.label}
          </Link>
        ))}
      </nav>

      {error ? <p className="cdk-error">{error}</p> : null}

      {active === "strategy" && (
        <DocSection
          id="strategy"
          title="Strategy"
          empty="No strategy yet."
          section="strategy"
          docs={desk.strategy}
          clientId={clientId}
          onChanged={() => void load(desk.period)}
        />
      )}

      {active === "questionnaire" && (
        <DocSection
          id="questionnaire"
          title="Questionnaire"
          empty="No questionnaire yet."
          section="questionnaire"
          docs={desk.questionnaire.docs}
          note={
            desk.questionnaire.onboardingCompletedAt
              ? `Questionnaire marked complete on onboarding${
                  when(desk.questionnaire.onboardingCompletedAt)
                    ? ` · ${when(desk.questionnaire.onboardingCompletedAt)}`
                    : ""
                }.`
              : ""
          }
          clientId={clientId}
          onChanged={() => void load(desk.period)}
        />
      )}

      {active === "brand" && (
        <BrandGuide
          clientId={clientId}
          name={desk.client.name}
          logoUrl={desk.client.logoUrl}
          brand={desk.brand}
          onChanged={() => void load(desk.period)}
          onLogo={(file) => void uploadLogo(file)}
        />
      )}

      {active === "deliverables" && (
        <section className="cdk-section" id="deliverables">
          <div className="cdk-section-head">
            <h2>Deliverables</h2>
            <div className="cdk-month">
              <button type="button" aria-label="Previous month" onClick={() => shiftMonth(-1)}>
                ‹
              </button>
              <span>
                {desk.periodLabel}
                {count ? ` · ${count}` : ""}
              </span>
              <button type="button" aria-label="Next month" onClick={() => shiftMonth(1)}>
                ›
              </button>
            </div>
          </div>
          {desk.deliverables.items.length === 0 ? (
            <p className="cdk-empty">No campaigns filed in this month.</p>
          ) : (
            <ul className="cdk-list">
              {desk.deliverables.items.map((item) => (
                <li key={item.key}>
                  <Link href={item.href}>{item.title}</Link>
                  <span className={item.met ? "is-met" : ""}>{item.statusLabel}</span>
                </li>
              ))}
            </ul>
          )}
          {desk.deliverables.extras.length ? (
            <ul className="cdk-list cdk-extras">
              {desk.deliverables.extras.map((item) => (
                <li key={item.id}>
                  <span>{item.title}</span>
                  <span className={item.status === "done" ? "is-met" : ""}>
                    {item.status === "done" ? "Done" : "Open"}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      )}

      {active === "designs" && (
        <section className="cdk-section" id="designs">
          <h2>Past designs</h2>
          {desk.designs.length === 0 ? (
            <p className="cdk-empty">No email designs in Campaign Desk yet.</p>
          ) : (
            <div className="cdk-designs">
              {desk.designs.map((item) => (
                <article key={item.id} className="cdk-design">
                  {item.hasPreview && item.html.trim() ? (
                    <DesignThumb html={item.html} />
                  ) : (
                    <span className="cdk-thumb">
                      <span className="cdk-thumb-empty">No preview</span>
                    </span>
                  )}
                  <button
                    type="button"
                    className="cdk-design-open"
                    onClick={() => void openDesign(item)}
                    disabled={!item.hasPreview}
                  >
                    <span className="cdk-design-title">{item.title}</span>
                    <span className="cdk-design-meta">
                      {item.campaignTitle === item.title
                        ? item.statusLabel
                        : `${item.campaignTitle} · ${item.statusLabel}`}
                    </span>
                  </button>
                </article>
              ))}
            </div>
          )}
        </section>
      )}

      {active === "inspiration" && (
        <Inspiration
          clientId={clientId}
          items={desk.inspiration}
          onChanged={() => void load(desk.period)}
        />
      )}

      {preview ? (
        <div
          className="modal-backdrop am-preview-layer"
          role="dialog"
          aria-modal="true"
          aria-label={`${preview.title} preview`}
          onClick={() => setPreview(null)}
        >
          <div
            className={`card card-pad am-preview-modal is-preview-only${
              preview.kind === "sms" ? " is-sms" : ""
            }`}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="am-preview-head">
              <div>
                <p className="eyebrow" style={{ margin: 0 }}>
                  {preview.kind === "sms" ? "SMS preview" : "Email preview"}
                </p>
                <h2 className="h2" style={{ margin: "4px 0 0" }}>
                  {preview.title}
                </h2>
              </div>
              <div className="cdk-preview-actions">
                <Link href={preview.href}>Open in Campaigns</Link>
                <button type="button" className="btn btn-ghost btn-sm" autoFocus onClick={() => setPreview(null)}>
                  Close
                </button>
              </div>
            </div>
            {preview.loading ? (
              <p className="empty">Loading preview…</p>
            ) : preview.html.trim() ? (
              <EmailPreview html={preview.html} interactive={preview.interactive} />
            ) : (
              <p className="empty">Nothing to preview yet.</p>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Inspiration({
  clientId,
  items,
  onChanged,
}: {
  clientId: string;
  items: Desk["inspiration"];
  onChanged: () => void;
}) {
  const [url, setUrl] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function addLink(e: FormEvent) {
    e.preventDefault();
    if (!url.trim() || busy) return;
    setBusy(true);
    setError("");
    const res = await fetch(`/api/lifecycle/clients/${clientId}/inspiration`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, note }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    setBusy(false);
    if (!res.ok) {
      setError(data.error || "Could not add that.");
      return;
    }
    setUrl("");
    setNote("");
    onChanged();
  }

  async function addFile(file: File) {
    setBusy(true);
    setError("");
    const body = new FormData();
    body.set("note", note);
    body.set("file", file);
    const res = await fetch(`/api/lifecycle/clients/${clientId}/inspiration`, { method: "POST", body });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    setBusy(false);
    if (!res.ok) {
      setError(data.error || "Could not add that image.");
      return;
    }
    setNote("");
    onChanged();
  }

  async function remove(id: string) {
    setBusy(true);
    const res = await fetch(`/api/lifecycle/clients/${clientId}/inspiration/${id}`, { method: "DELETE" });
    setBusy(false);
    if (!res.ok) {
      setError("Could not remove that.");
      return;
    }
    onChanged();
  }

  return (
    <section className="cdk-section" id="inspiration">
      <h2>Inspiration</h2>
      {items.length === 0 ? <p className="cdk-empty">Add an image or a link.</p> : null}
      {items.length ? (
        <div className="cdk-board">
          {items.map((item) => (
            <article key={item.id} className="cdk-pin">
              {item.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={item.href} alt="" />
              ) : (
                <a href={item.href} target="_blank" rel="noreferrer">
                  {item.href.replace(/^https?:\/\//, "")}
                </a>
              )}
              {item.note ? <p>{item.note}</p> : null}
              <button type="button" className="cdk-quiet" disabled={busy} onClick={() => void remove(item.id)}>
                Remove
              </button>
            </article>
          ))}
        </div>
      ) : null}
      <form className="cdk-add" onSubmit={(e) => void addLink(e)}>
        <input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="Image URL or link"
          aria-label="Inspiration link"
          disabled={busy}
        />
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Note"
          aria-label="Inspiration note"
          disabled={busy}
        />
        <button type="submit" className="btn btn-sm" disabled={busy || !url.trim()}>
          {busy ? "Adding…" : "Add"}
        </button>
        <label className="edh-logo-upload cdk-file">
          Upload
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void addFile(file);
            }}
          />
        </label>
      </form>
      {error ? <p className="cdk-error">{error}</p> : null}
    </section>
  );
}
