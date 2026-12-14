"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent, type ClipboardEvent } from "react";
import { EmailPreview } from "@/components/EmailPreview";
import { OwnerChip } from "@/components/EmailOwner";
import { mdToHtml } from "@/lib/asset-kinds";
import { htmlClipboardToMarkdown, looksLikeRichHtml } from "@/lib/html-to-markdown";
import { shiftPeriod } from "@/lib/period";

type LinkCard = { id: string; label: string; url: string; previewUrl: string | null };
type FileCard = { id: string; label: string; filename: string; mime: string; href: string };
type SectionName = "strategy" | "questionnaire" | "brand";

type Desk = {
  client: { id: string; name: string; emailOwner: string; logoUrl: string | null };
  period: string;
  periodLabel: string;
  strategy: { body: string; links: LinkCard[]; files: FileCard[] };
  questionnaire: {
    body: string;
    links: LinkCard[];
    files: FileCard[];
    onboardingCompletedAt: string | null;
  };
  brand: {
    colors: string;
    fonts: string;
    voice: string;
    dos: string;
    source: "saved" | "guide" | "empty";
    assetUrl: string | null;
    links: LinkCard[];
    files: FileCard[];
  };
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

const SECTIONS = [
  { id: "strategy", label: "Strategy" },
  { id: "questionnaire", label: "Questionnaire" },
  { id: "brand", label: "Brand guide" },
  { id: "deliverables", label: "Deliverables" },
  { id: "designs", label: "Past designs" },
  { id: "inspiration", label: "Inspiration" },
] as const;

function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[words.length - 1][0]).toUpperCase();
}

function swatches(colors: string): string[] {
  const found = colors.match(/#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g) || [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of found) {
    const hex =
      raw.length === 4
        ? `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}`.toUpperCase()
        : raw.toUpperCase();
    if (seen.has(hex)) continue;
    seen.add(hex);
    out.push(hex);
  }
  return out;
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

function prose(body: string): string {
  return mdToHtml(body);
}

function LinkList({
  links,
  files,
  assetUrl,
  busyId,
  onRemove,
}: {
  links: LinkCard[];
  files: FileCard[];
  assetUrl?: string | null;
  busyId: string;
  onRemove: (id: string) => void;
}) {
  if (!links.length && !files.length && !assetUrl) return null;
  return (
    <div className="cdk-links">
      {assetUrl ? (
        <article className="cdk-link">
          <a href={assetUrl} target="_blank" rel="noreferrer">
            Logo and assets
          </a>
        </article>
      ) : null}
      {links.map((link) => (
        <article key={link.id} className="cdk-link">
          <div className="cdk-link-bar">
            <a href={link.url} target="_blank" rel="noreferrer">
              {link.label}
            </a>
            <button
              type="button"
              className="cdk-quiet"
              disabled={busyId === link.id}
              onClick={() => onRemove(link.id)}
            >
              Remove
            </button>
          </div>
          {link.previewUrl ? (
            <iframe
              className="cdk-embed"
              title={link.label}
              src={link.previewUrl}
              loading="lazy"
            />
          ) : null}
        </article>
      ))}
      {files.map((file) => (
        <article key={file.id} className="cdk-link">
          <div className="cdk-link-bar">
            <a href={file.href} target="_blank" rel="noreferrer">
              {file.label}
            </a>
            <button
              type="button"
              className="cdk-quiet"
              disabled={busyId === file.id}
              onClick={() => onRemove(file.id)}
            >
              Remove
            </button>
          </div>
          {file.mime === "application/pdf" ? (
            <iframe className="cdk-embed" title={file.label} src={file.href} />
          ) : null}
          {file.mime.startsWith("image/") ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img className="cdk-file-img" src={file.href} alt="" />
          ) : null}
        </article>
      ))}
    </div>
  );
}

export function ClientDesk({
  clientId,
  initialPeriod,
}: {
  clientId: string;
  initialPeriod: string;
}) {
  const [desk, setDesk] = useState<Desk | null>(null);
  const [loading, setLoading] = useState(true);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState("");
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
    document.title = `${desk.client.name} · Email Department Hub`;
    return () => {
      document.title = previous;
    };
  }, [desk]);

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
    window.history.replaceState(null, "", `${url.pathname}${url.search}`);
    void load(next);
  }

  async function removeEntry(id: string) {
    setBusyId(id);
    const res = await fetch(`/api/lifecycle/clients/${clientId}/entries/${id}`, { method: "DELETE" });
    setBusyId("");
    if (!res.ok) {
      setError("Could not remove that.");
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

      <nav className="cdk-nav" aria-label="Client sections">
        {SECTIONS.map((section) => (
          <a key={section.id} href={`#${section.id}`}>
            {section.label}
          </a>
        ))}
      </nav>

      {error ? <p className="cdk-error">{error}</p> : null}

      <NoteSection
        id="strategy"
        title="Strategy"
        body={desk.strategy.body}
        empty="Paste the strategy, or add the Google Doc."
        clientId={clientId}
        section="strategy"
        links={desk.strategy.links}
        files={desk.strategy.files}
        busyId={busyId}
        onChanged={() => void load(desk.period)}
        onRemove={(id) => void removeEntry(id)}
      />

      <NoteSection
        id="questionnaire"
        title="Questionnaire"
        body={desk.questionnaire.body}
        empty="Paste the answers, or add the questionnaire."
        clientId={clientId}
        section="questionnaire"
        links={desk.questionnaire.links}
        files={desk.questionnaire.files}
        note={
          desk.questionnaire.onboardingCompletedAt
            ? `Questionnaire marked complete on onboarding${
                when(desk.questionnaire.onboardingCompletedAt)
                  ? ` · ${when(desk.questionnaire.onboardingCompletedAt)}`
                  : ""
              }.`
            : ""
        }
        busyId={busyId}
        onChanged={() => void load(desk.period)}
        onRemove={(id) => void removeEntry(id)}
      />

      <section className="cdk-section" id="brand">
        <h2>Brand guide</h2>
        <BrandFields
          clientId={clientId}
          name={desk.client.name}
          logoUrl={desk.client.logoUrl}
          colors={desk.brand.colors}
          fonts={desk.brand.fonts}
          voice={desk.brand.voice}
          dos={desk.brand.dos}
          source={desk.brand.source}
          onChanged={() => void load(desk.period)}
        />
        <LinkList
          links={desk.brand.links}
          files={desk.brand.files}
          assetUrl={desk.brand.assetUrl}
          busyId={busyId}
          onRemove={(id) => void removeEntry(id)}
        />
        <EntryAttach clientId={clientId} section="brand" onAdded={() => void load(desk.period)} />
      </section>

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

      <section className="cdk-section" id="designs">
        <h2>Past designs</h2>
        {desk.designs.length === 0 ? (
          <p className="cdk-empty">No email designs in Campaign Desk yet.</p>
        ) : (
          <div className="cdk-designs">
            {desk.designs.map((item) => (
              <article key={item.id} className="cdk-design">
                <span className="cdk-thumb" aria-hidden="true">
                  {item.hasPreview ? (
                    <iframe
                      title=""
                      src={`/api/lifecycle/clients/${clientId}/designs/${item.id}?frame=1`}
                      tabIndex={-1}
                    />
                  ) : (
                    <span className="cdk-thumb-empty">No preview</span>
                  )}
                </span>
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

      <Inspiration
        clientId={clientId}
        items={desk.inspiration}
        onChanged={() => void load(desk.period)}
      />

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

function NoteSection({
  id,
  title,
  body,
  empty,
  note,
  clientId,
  section,
  links,
  files,
  busyId,
  onChanged,
  onRemove,
}: {
  id: string;
  title: string;
  body: string;
  empty: string;
  note?: string;
  clientId: string;
  section: "strategy" | "questionnaire";
  links: LinkCard[];
  files: FileCard[];
  busyId: string;
  onChanged: () => void;
  onRemove: (id: string) => void;
}) {
  const [editing, setEditing] = useState(!body.trim());
  const [draft, setDraft] = useState(body);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setDraft(body);
    setEditing(!body.trim());
  }, [body]);

  function onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const html = event.clipboardData.getData("text/html");
    if (!html || !looksLikeRichHtml(html)) return;
    event.preventDefault();
    const markdown = htmlClipboardToMarkdown(html);
    const target = event.currentTarget;
    const start = target.selectionStart;
    const end = target.selectionEnd;
    const next = draft.slice(0, start) + markdown + draft.slice(end);
    setDraft(next);
  }

  async function save() {
    setSaving(true);
    setError("");
    const res = await fetch(`/api/lifecycle/clients/${clientId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ section, body: draft }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    setSaving(false);
    if (!res.ok) {
      setError(data.error || "Could not save.");
      return;
    }
    onChanged();
  }

  return (
    <section className="cdk-section" id={id}>
      <div className="cdk-section-head">
        <h2>{title}</h2>
        {body.trim() && !editing ? (
          <button type="button" className="cdk-quiet" onClick={() => setEditing(true)}>
            Edit
          </button>
        ) : null}
      </div>
      {note ? <p className="cdk-note">{note}</p> : null}
      {editing ? (
        <div className="cdk-editor">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onPaste={onPaste}
            placeholder={empty}
            aria-label={title}
            rows={8}
          />
          <button type="button" className="btn btn-sm" disabled={saving} onClick={() => void save()}>
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      ) : (
        <div className="cdk-prose" dangerouslySetInnerHTML={{ __html: prose(body) }} />
      )}
      {error ? <p className="cdk-error">{error}</p> : null}
      {!editing && !body.trim() && !links.length && !files.length ? <p className="cdk-empty">{empty}</p> : null}
      <LinkList links={links} files={files} busyId={busyId} onRemove={onRemove} />
      <EntryAttach clientId={clientId} section={section} onAdded={onChanged} />
    </section>
  );
}

function EntryAttach({
  clientId,
  section,
  onAdded,
}: {
  clientId: string;
  section: SectionName;
  onAdded: () => void;
}) {
  const [label, setLabel] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function addLink(e: FormEvent) {
    e.preventDefault();
    if (!url.trim() || busy) return;
    setBusy(true);
    setError("");
    const res = await fetch(`/api/lifecycle/clients/${clientId}/entries`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ section, label, url }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string; duplicate?: boolean };
    setBusy(false);
    if (!res.ok) {
      setError(data.error || "Could not add that link.");
      return;
    }
    if (data.duplicate) setError("That link is already here.");
    setLabel("");
    setUrl("");
    onAdded();
  }

  async function addFile(file: File) {
    setBusy(true);
    setError("");
    const body = new FormData();
    body.set("section", section);
    body.set("label", label.trim() || file.name);
    body.set("file", file);
    const res = await fetch(`/api/lifecycle/clients/${clientId}/entries`, { method: "POST", body });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    setBusy(false);
    if (!res.ok) {
      setError(data.error || "Could not attach that file.");
      return;
    }
    setLabel("");
    onAdded();
  }

  return (
    <div className="cdk-attach">
      <form className="cdk-add" onSubmit={(e) => void addLink(e)}>
        <input
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          placeholder="Label"
          aria-label={`${section} link label`}
          disabled={busy}
        />
        <input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="Google Doc or Drive link"
          aria-label={`${section} link`}
          disabled={busy}
        />
        <button type="submit" className="btn btn-sm" disabled={busy || !url.trim()}>
          {busy ? "Adding…" : "Add link"}
        </button>
      </form>
      <label className="edh-logo-upload cdk-file">
        Attach a file
        <input
          type="file"
          disabled={busy}
          accept=".pdf,.doc,.docx,.txt,.md,.png,.jpg,.jpeg,.webp,.gif,application/pdf,image/*"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void addFile(file);
          }}
        />
      </label>
      {error ? <p className="cdk-error">{error}</p> : null}
    </div>
  );
}

function BrandFields({
  clientId,
  name,
  logoUrl,
  colors,
  fonts,
  voice,
  dos,
  source,
  onChanged,
}: {
  clientId: string;
  name: string;
  logoUrl: string | null;
  colors: string;
  fonts: string;
  voice: string;
  dos: string;
  source: "saved" | "guide" | "empty";
  onChanged: () => void;
}) {
  const [colorDraft, setColorDraft] = useState(colors);
  const [fontDraft, setFontDraft] = useState(fonts);
  const [logoError, setLogoError] = useState("");
  const [logoSaving, setLogoSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setColorDraft(colors);
    setFontDraft(fonts);
  }, [colors, fonts]);

  async function saveBrand() {
    if (colorDraft === colors && fontDraft === fonts) return;
    setError("");
    const res = await fetch(`/api/lifecycle/clients/${clientId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ colors: colorDraft, fonts: fontDraft }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      setError(data.error || "Could not save the brand guide.");
      return;
    }
    onChanged();
  }

  async function uploadLogo(file: File) {
    if (file.size > 2 * 1024 * 1024) {
      setLogoError("Logo must be 2 MB or smaller.");
      return;
    }
    setLogoSaving(true);
    setLogoError("");
    const body = new FormData();
    body.append("logo", file);
    const res = await fetch(`/api/revenue/clients/${clientId}/logo`, { method: "POST", body });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    setLogoSaving(false);
    if (!res.ok) {
      setLogoError(data.error || "Could not upload that logo.");
      return;
    }
    onChanged();
  }

  const chips = swatches(colorDraft);

  return (
    <div className="cdk-brand">
      <div className="cdk-brand-logo">
        <Mark name={name} logoUrl={logoUrl} large />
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
        {logoError ? <p className="cdk-error">{logoError}</p> : null}
      </div>
      <div className="cdk-brand-fields">
        {source === "guide" ? <p className="cdk-note">From the uploaded brand guide.</p> : null}
        {chips.length ? (
          <div className="cdk-swatches">
            {chips.map((hex) => (
              <span key={hex}>
                <i style={{ background: hex }} />
                {hex}
              </span>
            ))}
          </div>
        ) : null}
        <label>
          <span>Colors</span>
          <input
            value={colorDraft}
            onChange={(e) => setColorDraft(e.target.value)}
            onBlur={() => void saveBrand()}
            placeholder="#111111 · #F5F5F5"
            aria-label="Brand colors"
          />
        </label>
        <label>
          <span>Fonts</span>
          <input
            value={fontDraft}
            onChange={(e) => setFontDraft(e.target.value)}
            onBlur={() => void saveBrand()}
            placeholder="Headlines, body"
            aria-label="Brand fonts"
          />
        </label>
        {voice ? <p className="cdk-voice">{voice}</p> : null}
        {dos ? <p className="cdk-voice">{dos}</p> : null}
        {error ? <p className="cdk-error">{error}</p> : null}
      </div>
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
