/**
 * Strategy, questionnaire, and brand-guide documents on a client page.
 *
 * Each document is markdown the team can read and edit. A brand guide also
 * has structured colors, type, voice, and lists. Names match with
 * normalizeClientMatchKey, the same fold the duplicate-client groups use.
 * Nothing here runs from startup or migrate().
 */

import { nanoid } from "nanoid";
import { normalizeClientMatchKey } from "./basecamp-client-match";
import { cleanDeskUrl, deskUrlKey } from "./google-drive-link";
import { getAccountBrandGuidelines } from "./lifecycle-account-playbook";
import { uploadedBrandGuide } from "./lifecycle-brand-guides";
import { getDb, nowIso, type RevClient } from "./db";
import { getRevClient, listRevClients } from "./revenue";

export const DOC_SECTIONS = ["strategy", "questionnaire", "brand_guide"] as const;
export type DocSection = (typeof DOC_SECTIONS)[number];

const CONTENT_MAX = 1_500_000;
const TITLE_MAX = 200;
const TEXT_MAX = 20_000;

export type DeskDoc = {
  id: string;
  section: DocSection;
  title: string;
  docDate: string;
  contentMd: string;
  sourceUrl: string;
  sort: number;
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
  /** saved: a row in client_desk_brand. guide: an uploaded kit, not yet saved. */
  source: "saved" | "guide" | "empty";
};

type DocRow = {
  id: string;
  section: string;
  title: string;
  doc_date: string;
  content_md: string;
  source_url: string;
  source_key: string;
  sort_order: number;
};

function isSection(value: string): value is DocSection {
  return (DOC_SECTIONS as readonly string[]).includes(value);
}

function clip(value: string, max: number): string {
  return value.replace(/\u0000/g, "").trim().slice(0, max);
}

function ymd(value: string): string {
  const text = value.trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : "";
}

function expandHex(raw: string): string {
  const hex = raw.trim();
  if (/^#[0-9a-fA-F]{3}$/.test(hex)) {
    return `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`.toUpperCase();
  }
  if (/^#[0-9a-fA-F]{6}$/.test(hex)) return hex.toUpperCase();
  return "";
}

function stringList(value: unknown, max = 40): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const text = clip(item, 500);
    if (text) out.push(text);
    if (out.length >= max) break;
  }
  return out;
}

export function parseBrandColors(value: unknown): BrandColor[] {
  if (!Array.isArray(value)) return [];
  const out: BrandColor[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const row = item as { name?: unknown; hex?: unknown; usage?: unknown };
    const hex = expandHex(typeof row.hex === "string" ? row.hex : "");
    if (!hex) continue;
    out.push({
      name: clip(typeof row.name === "string" ? row.name : "", 80),
      hex,
      usage: clip(typeof row.usage === "string" ? row.usage : "", 200),
    });
    if (out.length >= 24) break;
  }
  return out;
}

export function parseBrandFonts(value: unknown): BrandFont[] {
  if (!Array.isArray(value)) return [];
  const out: BrandFont[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const row = item as { name?: unknown; role?: unknown; usage?: unknown };
    const name = clip(typeof row.name === "string" ? row.name : "", 80);
    if (!name) continue;
    out.push({
      name,
      role: clip(typeof row.role === "string" ? row.role : "", 80),
      usage: clip(typeof row.usage === "string" ? row.usage : "", 200),
    });
    if (out.length >= 12) break;
  }
  return out;
}

function colorsFromLine(text: string): BrandColor[] {
  const out: BrandColor[] = [];
  for (const part of text.split(/[·|]/)) {
    const piece = part.trim();
    const found = piece.match(/#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/);
    if (!found) continue;
    const hex = expandHex(found[0]);
    if (!hex) continue;
    out.push({
      name: piece.replace(found[0], "").replace(/[-–—:]+/g, " ").trim(),
      hex,
      usage: "",
    });
  }
  return out;
}

function toDoc(row: DocRow): DeskDoc {
  return {
    id: row.id,
    section: isSection(row.section) ? row.section : "strategy",
    title: row.title,
    docDate: row.doc_date,
    contentMd: row.content_md,
    sourceUrl: row.source_url,
    sort: row.sort_order,
  };
}

export function listDeskDocs(clientId: string, section?: DocSection): DeskDoc[] {
  const rows = (
    section
      ? getDb()
          .prepare(
            `SELECT id, section, title, doc_date, content_md, source_url, source_key, sort_order
               FROM client_desk_docs
              WHERE client_id = ? AND section = ?
              ORDER BY sort_order ASC, doc_date DESC, title ASC`
          )
          .all(clientId, section)
      : getDb()
          .prepare(
            `SELECT id, section, title, doc_date, content_md, source_url, source_key, sort_order
               FROM client_desk_docs
              WHERE client_id = ?
              ORDER BY section ASC, sort_order ASC, doc_date DESC, title ASC`
          )
          .all(clientId)
  ) as DocRow[];
  return rows.map(toDoc);
}

function emptyBrand(): DeskBrand {
  return {
    colors: [],
    fonts: [],
    voice: "",
    dos: [],
    donts: [],
    audience: "",
    messaging: "",
    otherMd: "",
    sourceUrl: "",
    source: "empty",
  };
}

export function loadDeskBrand(clientId: string, clientName: string): DeskBrand {
  const row = getDb()
    .prepare(`SELECT * FROM client_desk_brand WHERE client_id = ?`)
    .get(clientId) as
    | {
        colors_json: string;
        fonts_json: string;
        voice: string;
        dos_json: string;
        donts_json: string;
        audience: string;
        messaging: string;
        other_md: string;
        source_url: string;
      }
    | undefined;
  if (row) {
    return {
      colors: parseBrandColors(safeJson(row.colors_json)),
      fonts: parseBrandFonts(safeJson(row.fonts_json)),
      voice: row.voice,
      dos: stringList(safeJson(row.dos_json)),
      donts: stringList(safeJson(row.donts_json)),
      audience: row.audience,
      messaging: row.messaging,
      otherMd: row.other_md,
      sourceUrl: row.source_url,
      source: "saved",
    };
  }
  const stored = getAccountBrandGuidelines(clientId);
  const guide = uploadedBrandGuide(clientName);
  const colorLine = stored.colors || guide?.colors || "";
  const fontLine = stored.fonts || guide?.fonts || "";
  const voice = stored.voiceTone || guide?.voiceTone || "";
  const notes = stored.dosAndDonts || guide?.dosAndDonts || "";
  const sourceUrl = /^https?:\/\//i.test(stored.logoAssetsUrl)
    ? stored.logoAssetsUrl
    : /^https?:\/\//i.test(guide?.logoAssetsUrl || "")
      ? guide?.logoAssetsUrl || ""
      : "";
  const colors = colorsFromLine(colorLine);
  if (!colors.length && !fontLine && !voice && !notes) return emptyBrand();
  return {
    colors,
    fonts: fontLine ? [{ name: fontLine, role: "", usage: "" }] : [],
    voice,
    dos: [],
    donts: [],
    audience: "",
    messaging: "",
    otherMd: notes,
    sourceUrl,
    source: "guide",
  };
}

function safeJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export type DeskDocInput = {
  section: string;
  title: string;
  docDate?: string;
  contentMd?: string;
  sourceUrl?: string;
};

export function saveDeskDoc(
  clientId: string,
  input: DeskDocInput & { id?: string }
): { ok: true; id: string } | { ok: false; error: string } {
  if (!getRevClient(clientId)) return { ok: false, error: "Unknown client." };
  if (!isSection(input.section)) return { ok: false, error: "Unknown section." };
  const title = clip(input.title || "", TITLE_MAX);
  if (!title) return { ok: false, error: "Add a title." };
  const content = clip(input.contentMd || "", CONTENT_MAX);
  const date = ymd(input.docDate || "");
  const href = input.sourceUrl ? cleanDeskUrl(input.sourceUrl) || "" : "";
  if (input.sourceUrl && input.sourceUrl.trim() && !href) {
    return { ok: false, error: "Source must be an http or https link." };
  }
  const key = href ? deskUrlKey(href) || "" : "";
  const ts = nowIso();
  if (input.id) {
    const existing = getDb()
      .prepare(`SELECT id FROM client_desk_docs WHERE id = ? AND client_id = ?`)
      .get(input.id, clientId) as { id: string } | undefined;
    if (!existing) return { ok: false, error: "That document is gone." };
    getDb()
      .prepare(
        `UPDATE client_desk_docs
            SET title = ?, doc_date = ?, content_md = ?, source_url = ?, source_key = ?, updated_at = ?
          WHERE id = ?`
      )
      .run(title, date, content, href, key, ts, input.id);
    return { ok: true, id: input.id };
  }
  const sort = getDb()
    .prepare(
      `SELECT COALESCE(MAX(sort_order), -1) AS n FROM client_desk_docs
        WHERE client_id = ? AND section = ?`
    )
    .get(clientId, input.section) as { n: number };
  const id = nanoid(12);
  getDb()
    .prepare(
      `INSERT INTO client_desk_docs
        (id, client_id, section, title, doc_date, content_md, source_url, source_key, sort_order, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(id, clientId, input.section, title, date, content, href, key, sort.n + 1, ts, ts);
  return { ok: true, id };
}

export function deleteDeskDoc(
  clientId: string,
  docId: string
): { ok: true } | { ok: false; error: string } {
  const result = getDb()
    .prepare(`DELETE FROM client_desk_docs WHERE id = ? AND client_id = ?`)
    .run(docId, clientId);
  if (!result.changes) return { ok: false, error: "That document is gone." };
  return { ok: true };
}

export type DeskBrandInput = {
  colors?: unknown;
  fonts?: unknown;
  voice?: string;
  dos?: unknown;
  donts?: unknown;
  audience?: string;
  messaging?: string;
  otherMd?: string;
  sourceUrl?: string;
};

type StoredBrand = {
  colors: BrandColor[];
  fonts: BrandFont[];
  voice: string;
  dos: string[];
  donts: string[];
  audience: string;
  messaging: string;
  otherMd: string;
  sourceUrl: string;
  sourceKey: string;
};

function composeDeskBrand(
  clientId: string,
  input: DeskBrandInput,
  currentOverride?: DeskBrand
): { ok: false; error: string } | { ok: true; hadSavedRow: boolean; before: DeskBrand; stored: StoredBrand } {
  if (!getRevClient(clientId)) return { ok: false, error: "Unknown client." };
  const current = currentOverride ?? loadDeskBrand(clientId, "");
  const colors = input.colors !== undefined ? parseBrandColors(input.colors) : current.colors;
  const fonts = input.fonts !== undefined ? parseBrandFonts(input.fonts) : current.fonts;
  const voice = input.voice !== undefined ? clip(input.voice, TEXT_MAX) : current.voice;
  const dos = input.dos !== undefined ? stringList(input.dos) : current.dos;
  const donts = input.donts !== undefined ? stringList(input.donts) : current.donts;
  const audience = input.audience !== undefined ? clip(input.audience, TEXT_MAX) : current.audience;
  const messaging = input.messaging !== undefined ? clip(input.messaging, TEXT_MAX) : current.messaging;
  const otherMd = input.otherMd !== undefined ? clip(input.otherMd, CONTENT_MAX) : current.otherMd;
  let sourceUrl = current.sourceUrl;
  if (input.sourceUrl !== undefined) {
    const raw = input.sourceUrl.trim();
    if (!raw) sourceUrl = "";
    else {
      const href = cleanDeskUrl(raw);
      if (!href) return { ok: false, error: "Source must be an http or https link." };
      sourceUrl = href;
    }
  }
  const sourceKey = sourceUrl ? deskUrlKey(sourceUrl) || "" : "";
  return {
    ok: true,
    hadSavedRow: current.source === "saved",
    before: current,
    stored: { colors, fonts, voice, dos, donts, audience, messaging, otherMd, sourceUrl, sourceKey },
  };
}

export function saveDeskBrand(
  clientId: string,
  input: DeskBrandInput
): { ok: true } | { ok: false; error: string } {
  const composed = composeDeskBrand(clientId, input);
  if (!composed.ok) return composed;
  const stored = composed.stored;
  getDb()
    .prepare(
      `INSERT INTO client_desk_brand
        (client_id, colors_json, fonts_json, voice, dos_json, donts_json, audience, messaging, other_md, source_url, source_key, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(client_id) DO UPDATE SET
         colors_json = excluded.colors_json,
         fonts_json = excluded.fonts_json,
         voice = excluded.voice,
         dos_json = excluded.dos_json,
         donts_json = excluded.donts_json,
         audience = excluded.audience,
         messaging = excluded.messaging,
         other_md = excluded.other_md,
         source_url = excluded.source_url,
         source_key = excluded.source_key,
         updated_at = excluded.updated_at`
    )
    .run(
      clientId,
      JSON.stringify(stored.colors),
      JSON.stringify(stored.fonts),
      stored.voice,
      JSON.stringify(stored.dos),
      JSON.stringify(stored.donts),
      stored.audience,
      stored.messaging,
      stored.otherMd,
      stored.sourceUrl,
      stored.sourceKey,
      nowIso()
    );
  return { ok: true };
}

export type ImportDoc = {
  section?: string;
  title?: string;
  doc_date?: string;
  source_url?: string;
  content_md?: string;
};

export type ImportBrand = {
  colors?: unknown;
  fonts?: unknown;
  voice?: string;
  dos?: unknown;
  donts?: unknown;
  audience?: string;
  messaging?: string;
  other_md?: string;
  source_url?: string;
};

export type ImportClient = {
  client?: string;
  docs?: ImportDoc[];
  brand?: ImportBrand;
};

export type DeskImportResult = {
  matched: Array<{ client: string; clientId: string; clientName: string; added: number }>;
  updated: Array<{ client: string; clientId: string; clientName: string; updated: number }>;
  skipped: Array<{ client: string; sourceUrl?: string; reason: string }>;
  unmatched: string[];
};

function brandFingerprint(brand: DeskBrand): string {
  return JSON.stringify({
    colors: brand.colors,
    fonts: brand.fonts,
    voice: brand.voice,
    dos: brand.dos,
    donts: brand.donts,
    audience: brand.audience,
    messaging: brand.messaging,
    otherMd: brand.otherMd,
    sourceUrl: brand.sourceUrl,
  });
}

type DocShadowRow = { title: string; docDate: string; content: string };
type DocShadow = Map<string, DocShadowRow>;

type ClassifiedDoc =
  | { status: "invalid"; reason: string }
  | { status: "unchanged" }
  | {
      status: "added" | "updated";
      section: DocSection;
      title: string;
      date: string;
      content: string;
      href: string;
      key: string;
      existingId: string | null;
    };

function docShadowKey(clientId: string, section: string, key: string): string {
  return `${clientId}\0${section}\0${key}`;
}

function classifyImportedDoc(clientId: string, doc: ImportDoc, shadow?: DocShadow): ClassifiedDoc {
  const sectionText = String(doc.section || "");
  if (!isSection(sectionText)) return { status: "invalid", reason: "Unknown section." };
  const section = sectionText;
  const title = clip(String(doc.title || ""), TITLE_MAX);
  if (!title) return { status: "invalid", reason: "Missing title." };
  const href = cleanDeskUrl(String(doc.source_url || ""));
  const key = href ? deskUrlKey(href) : null;
  if (!href || !key) return { status: "invalid", reason: "Missing source link." };
  const content = clip(String(doc.content_md || ""), CONTENT_MAX);
  const date = ymd(String(doc.doc_date || ""));
  const shadowed = shadow?.get(docShadowKey(clientId, section, key));
  const existing = shadowed
    ? { id: null as string | null, title: shadowed.title, doc_date: shadowed.docDate, content_md: shadowed.content }
    : (getDb()
        .prepare(
          `SELECT id, title, doc_date, content_md FROM client_desk_docs
            WHERE client_id = ? AND section = ? AND source_key = ?`
        )
        .get(clientId, section, key) as
        | { id: string; title: string; doc_date: string; content_md: string }
        | undefined);
  if (!existing) {
    return { status: "added", section, title, date, content, href, key, existingId: null };
  }
  if (existing.title === title && existing.doc_date === date && existing.content_md === content) {
    return { status: "unchanged" };
  }
  return {
    status: "updated",
    section,
    title,
    date,
    content,
    href,
    key,
    existingId: existing.id,
  };
}

function rememberDoc(shadow: DocShadow, clientId: string, doc: ClassifiedDoc): void {
  if (doc.status !== "added" && doc.status !== "updated") return;
  shadow.set(docShadowKey(clientId, doc.section, doc.key), {
    title: doc.title,
    docDate: doc.date,
    content: doc.content,
  });
}

function upsertImportedDoc(
  clientId: string,
  doc: ImportDoc
): { status: "added" | "updated" | "unchanged" } | { status: "invalid"; reason: string } {
  const decision = classifyImportedDoc(clientId, doc);
  if (decision.status === "invalid" || decision.status === "unchanged") return decision;
  const ts = nowIso();
  if (decision.status === "added") {
    const sort = getDb()
      .prepare(
        `SELECT COALESCE(MAX(sort_order), -1) AS n FROM client_desk_docs
          WHERE client_id = ? AND section = ?`
      )
      .get(clientId, decision.section) as { n: number };
    getDb()
      .prepare(
        `INSERT INTO client_desk_docs
          (id, client_id, section, title, doc_date, content_md, source_url, source_key, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        nanoid(12),
        clientId,
        decision.section,
        decision.title,
        decision.date,
        decision.content,
        decision.href,
        decision.key,
        sort.n + 1,
        ts,
        ts
      );
    return { status: "added" };
  }
  getDb()
    .prepare(
      `UPDATE client_desk_docs
          SET title = ?, doc_date = ?, content_md = ?, source_url = ?, updated_at = ?
        WHERE id = ?`
    )
    .run(decision.title, decision.date, decision.content, decision.href, ts, decision.existingId);
  return { status: "updated" };
}

function importBrandInput(brand: ImportBrand): DeskBrandInput {
  return {
    colors: brand.colors,
    fonts: brand.fonts,
    voice: typeof brand.voice === "string" ? brand.voice : "",
    dos: brand.dos,
    donts: brand.donts,
    audience: typeof brand.audience === "string" ? brand.audience : "",
    messaging: typeof brand.messaging === "string" ? brand.messaging : "",
    otherMd: typeof brand.other_md === "string" ? brand.other_md : "",
    sourceUrl: typeof brand.source_url === "string" ? brand.source_url : "",
  };
}

/** The brand a reload would see after saveDeskBrand wrote `stored`. */
function brandAsSaved(stored: StoredBrand): DeskBrand {
  return {
    colors: parseBrandColors(JSON.parse(JSON.stringify(stored.colors))),
    fonts: parseBrandFonts(JSON.parse(JSON.stringify(stored.fonts))),
    voice: stored.voice,
    dos: stringList(JSON.parse(JSON.stringify(stored.dos))),
    donts: stringList(JSON.parse(JSON.stringify(stored.donts))),
    audience: stored.audience,
    messaging: stored.messaging,
    otherMd: stored.otherMd,
    sourceUrl: stored.sourceUrl,
    source: "saved",
  };
}

function classifyImportedBrand(
  clientId: string,
  brand: ImportBrand,
  currentOverride?: DeskBrand
):
  | { status: "invalid"; reason: string }
  | { status: "added" | "updated" | "unchanged"; next: DeskBrand } {
  const next = importBrandInput(brand);
  if (next.sourceUrl && !cleanDeskUrl(next.sourceUrl)) {
    return { status: "invalid", reason: "Brand source must be an http or https link." };
  }
  const composed = composeDeskBrand(clientId, next, currentOverride);
  if (!composed.ok) return { status: "invalid", reason: composed.error };
  const after = brandAsSaved(composed.stored);
  if (composed.hadSavedRow && brandFingerprint(composed.before) === brandFingerprint(after)) {
    return { status: "unchanged", next: after };
  }
  return { status: composed.hadSavedRow ? "updated" : "added", next: after };
}

function upsertImportedBrand(
  clientId: string,
  brand: ImportBrand
): { status: "added" | "updated" | "unchanged" } | { status: "invalid"; reason: string } {
  const next = importBrandInput(brand);
  if (next.sourceUrl && !cleanDeskUrl(next.sourceUrl)) {
    return { status: "invalid", reason: "Brand source must be an http or https link." };
  }
  const before = loadDeskBrand(clientId, "");
  const hadRow = before.source === "saved";
  const saved = saveDeskBrand(clientId, next);
  if (!saved.ok) return { status: "invalid", reason: saved.error };
  const after = loadDeskBrand(clientId, "");
  if (hadRow && brandFingerprint(before) === brandFingerprint(after)) return { status: "unchanged" };
  return { status: hadRow ? "updated" : "added" };
}

export type DeskImportDryRun = {
  dry_run: true;
  clients: { matched: number; unmatched: number };
  /** Input names that matched no client. The live import returns this same list as `unmatched`. */
  unmatched: string[];
  /** Input names that matched more than one client. The live import lists these under `skipped`. */
  ambiguous: string[];
  docs: { insert: number; update: number; skip: number };
  brands: { upsert: number };
};

export function parseDeskImportBody(
  body: unknown
): { ok: true; entries: ImportClient[]; dryRun: boolean } | { ok: false; error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: 'Send { "confirm": "import", "entries": [ ... ] }.' };
  }
  const record = body as { confirm?: unknown; entries?: unknown; dry_run?: unknown };
  if (record.confirm !== "import") {
    return { ok: false, error: 'Confirm with "import" before this runs.' };
  }
  if (!Array.isArray(record.entries)) {
    return { ok: false, error: "entries must be a list." };
  }
  const entries: ImportClient[] = [];
  for (const item of record.entries) {
    if (!item || typeof item !== "object") continue;
    const row = item as ImportClient;
    entries.push({
      client: typeof row.client === "string" ? row.client : "",
      docs: Array.isArray(row.docs) ? (row.docs as ImportDoc[]) : [],
      brand: row.brand && typeof row.brand === "object" ? row.brand : undefined,
    });
  }
  return { ok: true, entries, dryRun: record.dry_run === true };
}

function clientsByMatchKey(): Map<string, RevClient[]> {
  const clients = listRevClients(true, { includeArchived: true });
  const byKey = new Map<string, RevClient[]>();
  for (const client of clients) {
    const key = normalizeClientMatchKey(client.name);
    if (!key) continue;
    const list = byKey.get(key) || [];
    list.push(client);
    byKey.set(key, list);
  }
  return byKey;
}

function skipUnwrittenDocs(preview: DeskImportDryRun, entry: ImportClient): void {
  preview.docs.skip += (entry.docs || []).length;
}

/**
 * Counts what importClientDeskDocs would write. Reads the current rows so a
 * repeated source URL is an update or a skip, and does not insert or update.
 */
export function previewClientDeskImport(entries: ImportClient[]): DeskImportDryRun {
  const byKey = clientsByMatchKey();
  const preview: DeskImportDryRun = {
    dry_run: true,
    clients: { matched: 0, unmatched: 0 },
    unmatched: [],
    ambiguous: [],
    docs: { insert: 0, update: 0, skip: 0 },
    brands: { upsert: 0 },
  };
  const docShadow: DocShadow = new Map();
  const brandShadow = new Map<string, DeskBrand>();
  for (const entry of entries) {
    const inputName = (entry.client || "").trim();
    if (!inputName) {
      skipUnwrittenDocs(preview, entry);
      continue;
    }
    const key = normalizeClientMatchKey(inputName);
    const found = key ? byKey.get(key) || [] : [];
    if (!found.length) {
      preview.clients.unmatched += 1;
      preview.unmatched.push(inputName);
      skipUnwrittenDocs(preview, entry);
      continue;
    }
    if (found.length > 1) {
      preview.ambiguous.push(inputName);
      skipUnwrittenDocs(preview, entry);
      continue;
    }
    const client = found[0];
    preview.clients.matched += 1;
    for (const doc of entry.docs || []) {
      const decision = classifyImportedDoc(client.id, doc, docShadow);
      if (decision.status === "added") preview.docs.insert += 1;
      else if (decision.status === "updated") preview.docs.update += 1;
      else preview.docs.skip += 1;
      rememberDoc(docShadow, client.id, decision);
    }
    if (!entry.brand) continue;
    const decision = classifyImportedBrand(client.id, entry.brand, brandShadow.get(client.id));
    if (decision.status === "added" || decision.status === "updated") {
      preview.brands.upsert += 1;
      brandShadow.set(client.id, decision.next);
    } else if (decision.status === "unchanged") {
      brandShadow.set(client.id, decision.next);
    }
  }
  return preview;
}

/**
 * Match each client and write their documents. The same source URL updates
 * that document instead of inserting another. This does not run on startup.
 */
export function importClientDeskDocs(entries: ImportClient[]): DeskImportResult {
  const byKey = clientsByMatchKey();

  const result: DeskImportResult = { matched: [], updated: [], skipped: [], unmatched: [] };
  for (const entry of entries) {
    const inputName = (entry.client || "").trim();
    if (!inputName) {
      result.skipped.push({ client: "", reason: "Missing client name." });
      continue;
    }
    const key = normalizeClientMatchKey(inputName);
    const found = key ? byKey.get(key) || [] : [];
    if (!found.length) {
      result.unmatched.push(inputName);
      continue;
    }
    if (found.length > 1) {
      result.skipped.push({
        client: inputName,
        reason: `More than one client matches (${found.map((c) => c.name).join(", ")}).`,
      });
      continue;
    }
    const client = found[0];
    let added = 0;
    let updated = 0;
    for (const doc of entry.docs || []) {
      const saved = upsertImportedDoc(client.id, doc);
      if (saved.status === "invalid") {
        result.skipped.push({
          client: inputName,
          sourceUrl: typeof doc.source_url === "string" ? doc.source_url : "",
          reason: saved.reason,
        });
        continue;
      }
      if (saved.status === "added") added += 1;
      else if (saved.status === "updated") updated += 1;
      else {
        result.skipped.push({
          client: inputName,
          sourceUrl: typeof doc.source_url === "string" ? doc.source_url : "",
          reason: "Already current.",
        });
      }
    }
    if (entry.brand) {
      const saved = upsertImportedBrand(client.id, entry.brand);
      const sourceUrl = typeof entry.brand.source_url === "string" ? entry.brand.source_url : "";
      if (saved.status === "invalid") {
        result.skipped.push({ client: inputName, sourceUrl, reason: saved.reason });
      } else if (saved.status === "added") added += 1;
      else if (saved.status === "updated") updated += 1;
      else result.skipped.push({ client: inputName, sourceUrl, reason: "Already current." });
    }
    if (added) {
      result.matched.push({
        client: inputName,
        clientId: client.id,
        clientName: client.name,
        added,
      });
    }
    if (updated) {
      result.updated.push({
        client: inputName,
        clientId: client.id,
        clientName: client.name,
        updated,
      });
    }
  }
  return result;
}
