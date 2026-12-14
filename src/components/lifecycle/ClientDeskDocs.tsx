"use client";

import { useEffect, useState, type ClipboardEvent, type FormEvent } from "react";
import { mdToHtml } from "@/lib/asset-kinds";
import { htmlClipboardToMarkdown, looksLikeRichHtml } from "@/lib/html-to-markdown";

export type DeskDoc = {
  id: string;
  section: "strategy" | "questionnaire" | "brand_guide";
  title: string;
  docDate: string;
  contentMd: string;
  sourceUrl: string;
};

export type BrandColor = { name: string; hex: string; usage: string };
export type BrandFont = { name: string; role: string; usage: string };

export type DeskBrand = {
  colors: BrandColor[];
  fonts: BrandFont[];
  voice: string;
  dos: string[];
  donts: string[];
  audience: string;
  messaging: string;
  otherMd: string;
  sourceUrl: string;
  source: "saved" | "guide" | "empty";
};

function prettyDate(ymd: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return "";
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function optionLabel(doc: DeskDoc): string {
  const date = prettyDate(doc.docDate);
  return date ? `${doc.title} · ${date}` : doc.title;
}

export function DocSection({
  id,
  title,
  empty,
  note,
  section,
  docs,
  clientId,
  onChanged,
}: {
  id: string;
  title: string;
  empty: string;
  note?: string;
  section: "strategy" | "questionnaire";
  docs: DeskDoc[];
  clientId: string;
  onChanged: () => void;
}) {
  const [activeId, setActiveId] = useState(docs[0]?.id || "");
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const [titleDraft, setTitleDraft] = useState("");
  const [dateDraft, setDateDraft] = useState("");
  const [sourceDraft, setSourceDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!docs.some((doc) => doc.id === activeId)) setActiveId(docs[0]?.id || "");
  }, [docs, activeId]);

  const doc = docs.find((item) => item.id === activeId) || null;

  useEffect(() => {
    setEditing(false);
    setDraft(doc?.contentMd || "");
    setTitleDraft(doc?.title || "");
    setDateDraft(doc?.docDate || "");
    setSourceDraft(doc?.sourceUrl || "");
  }, [doc?.id, doc?.contentMd, doc?.title, doc?.docDate, doc?.sourceUrl]);

  function onPaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const html = event.clipboardData.getData("text/html");
    if (!html || !looksLikeRichHtml(html)) return;
    event.preventDefault();
    const markdown = htmlClipboardToMarkdown(html);
    const target = event.currentTarget;
    const next = draft.slice(0, target.selectionStart) + markdown + draft.slice(target.selectionEnd);
    setDraft(next);
  }

  async function saveEdit() {
    if (!doc) return;
    setSaving(true);
    setError("");
    const res = await fetch(`/api/lifecycle/clients/${clientId}/docs/${doc.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        section,
        title: titleDraft,
        docDate: dateDraft,
        contentMd: draft,
        sourceUrl: sourceDraft,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    setSaving(false);
    if (!res.ok) {
      setError(data.error || "Could not save.");
      return;
    }
    setEditing(false);
    onChanged();
  }

  async function addDoc(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    const res = await fetch(`/api/lifecycle/clients/${clientId}/docs`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        section,
        title: titleDraft,
        docDate: dateDraft,
        contentMd: draft,
        sourceUrl: sourceDraft,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string; id?: string };
    setSaving(false);
    if (!res.ok) {
      setError(data.error || "Could not add that document.");
      return;
    }
    setAdding(false);
    setDraft("");
    setTitleDraft("");
    setDateDraft("");
    setSourceDraft("");
    if (data.id) setActiveId(data.id);
    onChanged();
  }

  return (
    <section className="cdk-section" id={id}>
      <div className="cdk-section-head">
        <h2>{title}</h2>
        {doc && !editing ? (
          <button type="button" className="cdk-quiet" onClick={() => setEditing(true)}>
            Edit
          </button>
        ) : null}
      </div>
      {note ? <p className="cdk-note">{note}</p> : null}
      {docs.length === 0 && !adding ? <p className="cdk-empty">{empty}</p> : null}
      {docs.length > 0 ? (
        <label className="cdk-switch">
          <span>Document</span>
          <select
            value={doc?.id || ""}
            aria-label={`${title} document`}
            onChange={(e) => {
              setAdding(false);
              setActiveId(e.target.value);
            }}
          >
            {docs.map((item) => (
              <option key={item.id} value={item.id}>
                {optionLabel(item)}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      {doc && !adding ? (
        editing ? (
          <DocEditor
            title={titleDraft}
            date={dateDraft}
            source={sourceDraft}
            body={draft}
            saving={saving}
            onTitle={setTitleDraft}
            onDate={setDateDraft}
            onSource={setSourceDraft}
            onBody={setDraft}
            onPaste={onPaste}
            onSave={() => void saveEdit()}
            saveLabel="Save"
          />
        ) : (
          <article className="cdk-doc">
            <header>
              <h3>{doc.title}</h3>
              {prettyDate(doc.docDate) ? <p>{prettyDate(doc.docDate)}</p> : null}
            </header>
            {doc.contentMd.trim() ? (
              <div className="cdk-prose" dangerouslySetInnerHTML={{ __html: mdToHtml(doc.contentMd) }} />
            ) : (
              <p className="cdk-empty">This document is empty.</p>
            )}
            {doc.sourceUrl ? (
              <p className="cdk-source">
                <a href={doc.sourceUrl} target="_blank" rel="noreferrer">
                  Source
                </a>
              </p>
            ) : null}
          </article>
        )
      ) : null}

      {adding ? (
        <form onSubmit={(e) => void addDoc(e)}>
          <DocEditor
            title={titleDraft}
            date={dateDraft}
            source={sourceDraft}
            body={draft}
            saving={saving}
            onTitle={setTitleDraft}
            onDate={setDateDraft}
            onSource={setSourceDraft}
            onBody={setDraft}
            onPaste={onPaste}
            onSave={() => {}}
            saveLabel="Add document"
            submit
          />
        </form>
      ) : (
        <button
          type="button"
          className="cdk-quiet cdk-add-doc"
          onClick={() => {
            setAdding(true);
            setEditing(false);
            setTitleDraft("");
            setDateDraft("");
            setSourceDraft("");
            setDraft("");
          }}
        >
          Add a document
        </button>
      )}
      {error ? <p className="cdk-error">{error}</p> : null}
    </section>
  );
}

function DocEditor({
  title,
  date,
  source,
  body,
  saving,
  onTitle,
  onDate,
  onSource,
  onBody,
  onPaste,
  onSave,
  saveLabel,
  submit,
}: {
  title: string;
  date: string;
  source: string;
  body: string;
  saving: boolean;
  onTitle: (value: string) => void;
  onDate: (value: string) => void;
  onSource: (value: string) => void;
  onBody: (value: string) => void;
  onPaste: (event: ClipboardEvent<HTMLTextAreaElement>) => void;
  onSave: () => void;
  saveLabel: string;
  submit?: boolean;
}) {
  return (
    <div className="cdk-editor">
      <input value={title} onChange={(e) => onTitle(e.target.value)} aria-label="Title" placeholder="Title" />
      <input type="date" value={date} onChange={(e) => onDate(e.target.value)} aria-label="Date" />
      <textarea value={body} onChange={(e) => onBody(e.target.value)} onPaste={onPaste} aria-label="Document" rows={12} />
      <input
        value={source}
        onChange={(e) => onSource(e.target.value)}
        aria-label="Source link"
        placeholder="Source link"
      />
      <button type={submit ? "submit" : "button"} className="btn btn-sm" disabled={saving} onClick={submit ? undefined : onSave}>
        {saving ? "Saving…" : saveLabel}
      </button>
    </div>
  );
}

function googleFontHref(names: string[]): string {
  const families = names
    .map((name) => name.trim())
    .filter((name) => /^[A-Za-z][A-Za-z0-9 ]{1,40}$/.test(name));
  if (!families.length) return "";
  const query = families.map((name) => `family=${encodeURIComponent(name)}:wght@400;600;700`).join("&");
  return `https://fonts.googleapis.com/css2?${query}&display=swap`;
}

export function BrandGuide({
  clientId,
  name,
  logoUrl,
  brand,
  onChanged,
  onLogo,
}: {
  clientId: string;
  name: string;
  logoUrl: string | null;
  brand: DeskBrand;
  onChanged: () => void;
  onLogo: (file: File) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [voice, setVoice] = useState(brand.voice);
  const [audience, setAudience] = useState(brand.audience);
  const [messaging, setMessaging] = useState(brand.messaging);
  const [otherMd, setOtherMd] = useState(brand.otherMd);
  const [dos, setDos] = useState(brand.dos.join("\n"));
  const [donts, setDonts] = useState(brand.donts.join("\n"));
  const [sourceUrl, setSourceUrl] = useState(brand.sourceUrl);
  const empty =
    brand.source === "empty" &&
    !logoUrl &&
    !brand.colors.length &&
    !brand.fonts.length &&
    !brand.voice &&
    !brand.otherMd;

  useEffect(() => {
    const href = googleFontHref(brand.fonts.map((font) => font.name));
    if (!href) return;
    const id = "cdk-brand-fonts";
    let link = document.getElementById(id) as HTMLLinkElement | null;
    if (!link) {
      link = document.createElement("link");
      link.id = id;
      link.rel = "stylesheet";
      document.head.appendChild(link);
    }
    link.href = href;
  }, [brand.fonts]);

  useEffect(() => {
    setVoice(brand.voice);
    setAudience(brand.audience);
    setMessaging(brand.messaging);
    setOtherMd(brand.otherMd);
    setDos(brand.dos.join("\n"));
    setDonts(brand.donts.join("\n"));
    setSourceUrl(brand.sourceUrl);
  }, [brand]);

  async function copyHex(hex: string) {
    try {
      await navigator.clipboard.writeText(hex);
      setCopied(hex);
    } catch {
      setCopied("");
    }
  }

  async function save() {
    setSaving(true);
    setError("");
    const res = await fetch(`/api/lifecycle/clients/${clientId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        brand: {
          colors: brand.colors,
          fonts: brand.fonts,
          voice,
          audience,
          messaging,
          otherMd,
          dos: dos.split("\n").map((line) => line.trim()).filter(Boolean),
          donts: donts.split("\n").map((line) => line.trim()).filter(Boolean),
          sourceUrl,
        },
      }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    setSaving(false);
    if (!res.ok) {
      setError(data.error || "Could not save the brand guide.");
      return;
    }
    setEditing(false);
    onChanged();
  }

  return (
    <section className="cdk-section" id="brand">
      <div className="cdk-section-head">
        <h2>Brand guide</h2>
        {!editing ? (
          <button type="button" className="cdk-quiet" onClick={() => setEditing(true)}>
            Edit
          </button>
        ) : null}
      </div>
      {empty ? <p className="cdk-empty">No brand guide yet.</p> : null}
      <div className="cdk-brand">
        <div className="cdk-brand-logo">
          <Mark name={name} logoUrl={logoUrl} />
          <label className="edh-logo-upload">
            Logo
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) onLogo(file);
              }}
            />
          </label>
        </div>
        <div className="cdk-brand-body">
          {brand.colors.length ? (
            <div className="cdk-swatches" aria-label="Colors">
              {brand.colors.map((color) => (
                <button
                  key={`${color.hex}-${color.name}`}
                  type="button"
                  className="cdk-swatch"
                  onClick={() => void copyHex(color.hex)}
                >
                  <i style={{ background: color.hex }} />
                  <span>
                    <strong>{color.name || color.hex}</strong>
                    <em>{copied === color.hex ? "Copied" : color.hex}</em>
                    {color.usage ? <small>{color.usage}</small> : null}
                  </span>
                </button>
              ))}
            </div>
          ) : null}
          {brand.fonts.length ? (
            <ul className="cdk-fonts">
              {brand.fonts.map((font) => (
                <li key={`${font.name}-${font.role}`}>
                  <strong style={{ fontFamily: `"${font.name}", sans-serif` }}>{font.name}</strong>
                  <span>
                    {[font.role, font.usage].filter(Boolean).join(" · ")}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          {editing ? (
            <div className="cdk-editor">
              <textarea value={voice} onChange={(e) => setVoice(e.target.value)} aria-label="Voice and tone" rows={4} placeholder="Voice and tone" />
              <textarea value={audience} onChange={(e) => setAudience(e.target.value)} aria-label="Audience" rows={3} placeholder="Audience" />
              <textarea value={messaging} onChange={(e) => setMessaging(e.target.value)} aria-label="Key messaging" rows={3} placeholder="Key messaging" />
              <textarea value={dos} onChange={(e) => setDos(e.target.value)} aria-label="Do" rows={4} placeholder="Do, one per line" />
              <textarea value={donts} onChange={(e) => setDonts(e.target.value)} aria-label="Don't" rows={4} placeholder="Don't, one per line" />
              <textarea value={otherMd} onChange={(e) => setOtherMd(e.target.value)} aria-label="Other notes" rows={6} />
              <input value={sourceUrl} onChange={(e) => setSourceUrl(e.target.value)} aria-label="Source link" placeholder="Source link" />
              <button type="button" className="btn btn-sm" disabled={saving} onClick={() => void save()}>
                {saving ? "Saving…" : "Save"}
              </button>
            </div>
          ) : (
            <>
              {brand.voice ? (
                <div>
                  <h3>Voice and tone</h3>
                  <p className="cdk-voice">{brand.voice}</p>
                </div>
              ) : null}
              {brand.dos.length ? (
                <div>
                  <h3>Do</h3>
                  <ul>{brand.dos.map((item) => <li key={item}>{item}</li>)}</ul>
                </div>
              ) : null}
              {brand.donts.length ? (
                <div>
                  <h3>{"Don't"}</h3>
                  <ul>{brand.donts.map((item) => <li key={item}>{item}</li>)}</ul>
                </div>
              ) : null}
              {brand.audience ? (
                <div>
                  <h3>Audience</h3>
                  <p className="cdk-voice">{brand.audience}</p>
                </div>
              ) : null}
              {brand.messaging ? (
                <div>
                  <h3>Key messaging</h3>
                  <p className="cdk-voice">{brand.messaging}</p>
                </div>
              ) : null}
              {brand.otherMd.trim() ? (
                <div className="cdk-prose" dangerouslySetInnerHTML={{ __html: mdToHtml(brand.otherMd) }} />
              ) : null}
              {brand.sourceUrl ? (
                <p className="cdk-source">
                  <a href={brand.sourceUrl} target="_blank" rel="noreferrer">
                    Source
                  </a>
                </p>
              ) : null}
            </>
          )}
          {error ? <p className="cdk-error">{error}</p> : null}
        </div>
      </div>
    </section>
  );
}

function Mark({ name, logoUrl }: { name: string; logoUrl: string | null }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => setFailed(false), [logoUrl]);
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = !words.length
    ? "?"
    : words.length === 1
      ? words[0].slice(0, 2).toUpperCase()
      : (words[0][0] + words[words.length - 1][0]).toUpperCase();
  if (logoUrl && !failed) {
    return (
      <span className="edh-logo cdk-logo-lg">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={logoUrl} alt="" onError={() => setFailed(true)} />
      </span>
    );
  }
  return (
    <span className="edh-logo cdk-logo-lg is-initials" aria-hidden="true">
      {letters}
    </span>
  );
}
