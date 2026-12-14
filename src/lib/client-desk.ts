/**
 * The Email Department client page: strategy, questionnaire, brand guide,
 * this month's deliverables, past email designs, and an inspiration board.
 *
 * Brand colors, fonts, and voice reuse lifecycle_account_brand and the
 * uploaded guides. The logo is the client's existing logo file. Deliverables
 * are the same month folder the hub counts, marked with countsAsDeliverableMet.
 * Drive links and pasted notes are stored here. Nothing in this module runs
 * on startup.
 */

import { nanoid } from "nanoid";
import { mdToHtml, renderAssetDoc, type AssetKind, type BodyFormat } from "./asset-kinds";
import { normalizeClientMatchKey } from "./basecamp-client-match";
import { operatorStatusLabel } from "./campaign-status";
import { loadCampaignMonthDesk } from "./campaign-month-desk-load";
import {
  classifyDeskFile,
  classifyInspirationImage,
  readDeskFile,
  removeDeskFile,
  writeDeskFile,
  type ClassifiedDeskFile,
} from "./client-desk-files";
import { countsAsDeliverableMet } from "./deliverable-met";
import { getDb, nowIso, type RevClient } from "./db";
import { sameLifecycleAccount } from "./email-launch";
import { cleanDeskUrl, deskUrlKey, googleDrivePreviewUrl } from "./google-drive-link";
import {
  getAccountBrandGuidelines,
  saveAccountBrandGuidelines,
} from "./lifecycle-account-playbook";
import { uploadedBrandGuide } from "./lifecycle-brand-guides";
import { deskDeliveredForPeriod, withDeskCounts } from "./lifecycle-hub-desk-count";
import { buildLifecycleHub } from "./lifecycle-hub";
import { currentPeriod, isValidPeriod, periodLabel } from "./period";
import { getRevClient, listRevClients, resolveClientLogoUrl } from "./revenue";

export const DESK_SECTIONS = ["strategy", "questionnaire", "brand"] as const;
export type DeskSection = (typeof DESK_SECTIONS)[number];

const IMPORT_SECTION: Record<string, DeskSection> = {
  brand_guide: "brand",
  strategy: "strategy",
  questionnaire: "questionnaire",
};

const TEXT_MAX = 200_000;
const LABEL_MAX = 140;
const NOTE_MAX = 500;

export type DeskLinkCard = {
  id: string;
  label: string;
  url: string;
  previewUrl: string | null;
};

export type DeskFileCard = {
  id: string;
  label: string;
  filename: string;
  mime: string;
  href: string;
};

export type DeskDocSection = {
  body: string;
  links: DeskLinkCard[];
  files: DeskFileCard[];
};

export type DeskDeliverable = {
  key: string;
  campaignId: string;
  title: string;
  status: string;
  statusLabel: string;
  met: boolean;
  href: string;
};

export type DeskExtra = {
  id: string;
  title: string;
  status: "open" | "done";
};

export type DeskDesign = {
  id: string;
  campaignId: string;
  title: string;
  campaignTitle: string;
  kind: string;
  statusLabel: string;
  updatedAt: string;
  hasPreview: boolean;
};

export type DeskPin = {
  id: string;
  kind: "image" | "link";
  href: string;
  note: string;
  image: boolean;
};

export type ClientDeskPayload = {
  client: {
    id: string;
    name: string;
    emailOwner: string;
    logoUrl: string | null;
  };
  period: string;
  periodLabel: string;
  strategy: DeskDocSection;
  questionnaire: DeskDocSection & {
    onboardingCompletedAt: string | null;
  };
  brand: {
    colors: string;
    fonts: string;
    voice: string;
    dos: string;
    source: "saved" | "guide" | "empty";
    assetUrl: string | null;
    links: DeskLinkCard[];
    files: DeskFileCard[];
  };
  deliverables: {
    quota: number;
    delivered: number;
    items: DeskDeliverable[];
    extras: DeskExtra[];
  };
  designs: DeskDesign[];
  inspiration: DeskPin[];
};

type EntryRow = {
  id: string;
  client_id: string;
  section: string;
  kind: string;
  label: string;
  body: string;
  url_key: string;
  stored_name: string;
  mime: string;
  created_at: string;
  updated_at: string;
};

function isSection(value: string): value is DeskSection {
  return (DESK_SECTIONS as readonly string[]).includes(value);
}

function clip(value: string, max: number): string {
  return value.trim().slice(0, max);
}

function accountFamily(client: RevClient): { ids: string[]; names: string[] } {
  const ids = [client.id];
  const names = [client.name];
  for (const other of listRevClients(true, { includeArchived: true })) {
    if (other.id === client.id) continue;
    if (!sameLifecycleAccount(client.name, other.name)) continue;
    ids.push(other.id);
    names.push(other.name);
  }
  return { ids, names };
}

function entriesFor(clientId: string): EntryRow[] {
  return getDb()
    .prepare(
      `SELECT * FROM client_desk_entries
        WHERE client_id = ?
        ORDER BY created_at ASC, id ASC`
    )
    .all(clientId) as EntryRow[];
}

function sectionDocs(clientId: string, section: DeskSection, rows: EntryRow[]): DeskDocSection {
  const mine = rows.filter((row) => row.section === section);
  const text = mine.find((row) => row.kind === "text");
  return {
    body: text?.body || "",
    links: mine
      .filter((row) => row.kind === "link")
      .map((row) => ({
        id: row.id,
        label: row.label || "Link",
        url: row.body,
        previewUrl: googleDrivePreviewUrl(row.body),
      })),
    files: mine
      .filter((row) => row.kind === "file")
      .map((row) => ({
        id: row.id,
        label: row.label || row.body || "File",
        filename: row.body || "file",
        mime: row.mime,
        href: `/api/lifecycle/clients/${clientId}/entries/${row.id}`,
      })),
  };
}

function hexSwatchList(colors: string): string[] {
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

export function brandColorSwatches(colors: string): string[] {
  return hexSwatchList(colors);
}

function onboardingCompletedAt(clientName: string): string | null {
  const key = normalizeClientMatchKey(clientName);
  if (!key) return null;
  const prospects = getDb()
    .prepare(`SELECT id, name FROM onboarding_prospects`)
    .all() as Array<{ id: string; name: string }>;
  const matches = prospects.filter((row) => normalizeClientMatchKey(row.name) === key);
  if (matches.length !== 1) return null;
  const step = getDb()
    .prepare(
      `SELECT completed, completed_at FROM onboarding_steps
        WHERE prospect_id = ? AND title = ?`
    )
    .get(matches[0].id, "Questionnaire Completed") as
    | { completed: number; completed_at: string | null }
    | undefined;
  if (!step || step.completed !== 1) return null;
  return step.completed_at;
}

function deliverableItems(
  client: RevClient,
  period: string
): { quota: number; delivered: number; items: DeskDeliverable[]; extras: DeskExtra[] } {
  const hub = withDeskCounts(buildLifecycleHub(period));
  const row = hub.clients.find(
    (item) => item.id === client.id || item.memberIds.includes(client.id)
  );
  const ids = new Set(row?.memberIds?.length ? row.memberIds : [client.id]);
  const desk = loadCampaignMonthDesk({ role: "admin", person: null }, null);
  const seen = new Set<string>();
  const items: DeskDeliverable[] = [];
  let delivered = 0;
  for (const card of desk.clients) {
    if (!card.id || !ids.has(card.id)) continue;
    const folder = card.months.find((month) => month.period === period);
    if (!folder) continue;
    delivered += deskDeliveredForPeriod(card, period);
    for (const campaign of folder.campaigns) {
      const key = `${campaign.id}:${campaign.emailId || ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const met = countsAsDeliverableMet({
        status: campaign.status,
        approvedChannel: campaign.approved_channel,
        sentForApprovalAt: campaign.sent_for_approval_at,
      });
      items.push({
        key,
        campaignId: campaign.id,
        title: campaign.title,
        status: campaign.status,
        statusLabel: operatorStatusLabel(campaign.status, campaign.approved_channel),
        met,
        href: `/admin/campaigns/${campaign.id}`,
      });
    }
  }
  const extras = (row?.deliverables || []).map((item) => ({
    id: item.id,
    title: item.title,
    status: item.status,
  }));
  return {
    quota: row?.quota ?? Math.max(0, client.monthly_email_quota || 0),
    delivered: row ? row.delivered : delivered,
    items,
    extras,
  };
}

function imageUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return /\.(png|jpe?g|gif|webp|avif)(\?|$)/i.test(url.pathname);
  } catch {
    return false;
  }
}

function inspirationPins(clientId: string): DeskPin[] {
  const rows = getDb()
    .prepare(
      `SELECT * FROM client_desk_inspiration
        WHERE client_id = ?
        ORDER BY created_at DESC, id DESC`
    )
    .all(clientId) as Array<{
    id: string;
    kind: string;
    url: string;
    stored_name: string;
    note: string;
  }>;
  return rows.map((row) => {
    if (row.kind === "image" && row.stored_name) {
      return {
        id: row.id,
        kind: "image" as const,
        href: `/api/lifecycle/clients/${clientId}/inspiration/${row.id}`,
        note: row.note,
        image: true,
      };
    }
    return {
      id: row.id,
      kind: row.kind === "image" ? ("image" as const) : ("link" as const),
      href: row.url,
      note: row.note,
      image: row.kind === "image" || imageUrl(row.url),
    };
  });
}

function designRows(ids: string[], names: string[]): DeskDesign[] {
  if (!ids.length && !names.length) return [];
  const nameKeys = [...new Set(names.map((name) => name.trim().toLowerCase()).filter(Boolean))];
  const idClause = ids.length ? `c.client_id IN (${ids.map(() => "?").join(",")})` : "0";
  const nameClause = nameKeys.length
    ? `OR lower(trim(c.client_name)) IN (${nameKeys.map(() => "?").join(",")})`
    : "";
  const rows = getDb()
    .prepare(
      `SELECT e.id, e.campaign_id, e.title, e.kind, e.html_content, e.media_url,
              e.updated_at, c.title AS campaign_title, c.status, c.approved_channel
         FROM campaign_emails e
         JOIN campaigns c ON c.id = e.campaign_id
        WHERE c.archived_at IS NULL
          AND e.kind IN ('email', 'sms')
          AND (${idClause} ${nameClause})
        ORDER BY e.updated_at DESC
        LIMIT 36`
    )
    .all(...ids, ...nameKeys) as Array<{
    id: string;
    campaign_id: string;
    title: string;
    kind: string;
    html_content: string;
    media_url: string | null;
    updated_at: string;
    campaign_title: string;
    status: string;
    approved_channel: string | null;
  }>;
  return rows.map((row) => ({
    id: row.id,
    campaignId: row.campaign_id,
    title: row.title || row.campaign_title,
    campaignTitle: row.campaign_title,
    kind: row.kind || "email",
    statusLabel: operatorStatusLabel(row.status, row.approved_channel),
    updatedAt: row.updated_at,
    hasPreview: Boolean((row.html_content || "").trim() || (row.media_url || "").trim()),
  }));
}

export function loadClientDesk(clientId: string, periodInput?: string | null): ClientDeskPayload | null {
  const client = getRevClient(clientId);
  if (!client) return null;
  const period = periodInput && isValidPeriod(periodInput) ? periodInput : currentPeriod();
  const family = accountFamily(client);
  const rows = entriesFor(client.id);
  const stored = getAccountBrandGuidelines(client.id, family.ids);
  const guide = uploadedBrandGuide(client.name);
  const colors = stored.colors || guide?.colors || "";
  const fonts = stored.fonts || guide?.fonts || "";
  const voice = stored.voiceTone || guide?.voiceTone || "";
  const dos = stored.dosAndDonts || guide?.dosAndDonts || "";
  const savedBrand = Boolean(stored.updatedAt && (stored.colors || stored.fonts || stored.voiceTone));
  const assetRaw = stored.logoAssetsUrl || guide?.logoAssetsUrl || "";
  const assetUrl = /^https?:\/\//i.test(assetRaw) ? assetRaw : null;
  const brandDocs = sectionDocs(client.id, "brand", rows);
  const questionnaire = sectionDocs(client.id, "questionnaire", rows);
  return {
    client: {
      id: client.id,
      name: client.name,
      emailOwner: client.email_owner || "",
      logoUrl: resolveClientLogoUrl(client),
    },
    period,
    periodLabel: periodLabel(period),
    strategy: sectionDocs(client.id, "strategy", rows),
    questionnaire: {
      ...questionnaire,
      onboardingCompletedAt: onboardingCompletedAt(client.name),
    },
    brand: {
      colors,
      fonts,
      voice,
      dos,
      source: savedBrand ? "saved" : guide && (colors || fonts || voice) ? "guide" : "empty",
      assetUrl,
      links: brandDocs.links,
      files: brandDocs.files,
    },
    deliverables: deliverableItems(client, period),
    designs: designRows(family.ids, family.names),
    inspiration: inspirationPins(client.id),
  };
}

export function saveDeskText(
  clientId: string,
  section: string,
  body: string
): { ok: true } | { ok: false; error: string } {
  if (!getRevClient(clientId)) return { ok: false, error: "Unknown client." };
  if (!isSection(section) || section === "brand") {
    return { ok: false, error: "Choose strategy or questionnaire." };
  }
  const text = String(body ?? "").replace(/\u0000/g, "").slice(0, TEXT_MAX);
  const ts = nowIso();
  const existing = getDb()
    .prepare(
      `SELECT id FROM client_desk_entries
        WHERE client_id = ? AND section = ? AND kind = 'text'`
    )
    .get(clientId, section) as { id: string } | undefined;
  if (existing) {
    getDb()
      .prepare(`UPDATE client_desk_entries SET body = ?, updated_at = ? WHERE id = ?`)
      .run(text, ts, existing.id);
  } else if (text.trim()) {
    getDb()
      .prepare(
        `INSERT INTO client_desk_entries
          (id, client_id, section, kind, label, body, url_key, stored_name, mime, created_at, updated_at)
         VALUES (?, ?, ?, 'text', '', ?, '', '', '', ?, ?)`
      )
      .run(nanoid(12), clientId, section, text, ts, ts);
  }
  return { ok: true };
}

export function addDeskLink(
  clientId: string,
  section: string,
  label: string,
  url: string
): { ok: true; id: string; duplicate: boolean } | { ok: false; error: string } {
  if (!getRevClient(clientId)) return { ok: false, error: "Unknown client." };
  if (!isSection(section)) return { ok: false, error: "Unknown section." };
  const href = cleanDeskUrl(url);
  const key = href ? deskUrlKey(href) : null;
  if (!href || !key) return { ok: false, error: "Add a full http or https link." };
  const name = clip(label, LABEL_MAX) || "Link";
  const existing = getDb()
    .prepare(
      `SELECT id FROM client_desk_entries
        WHERE client_id = ? AND section = ? AND kind = 'link' AND url_key = ?`
    )
    .get(clientId, section, key) as { id: string } | undefined;
  if (existing) return { ok: true, id: existing.id, duplicate: true };
  const id = nanoid(12);
  const ts = nowIso();
  try {
    getDb()
      .prepare(
        `INSERT INTO client_desk_entries
          (id, client_id, section, kind, label, body, url_key, stored_name, mime, created_at, updated_at)
         VALUES (?, ?, ?, 'link', ?, ?, ?, '', '', ?, ?)`
      )
      .run(id, clientId, section, name, href, key, ts, ts);
  } catch {
    const again = getDb()
      .prepare(
        `SELECT id FROM client_desk_entries
          WHERE client_id = ? AND section = ? AND kind = 'link' AND url_key = ?`
      )
      .get(clientId, section, key) as { id: string } | undefined;
    if (again) return { ok: true, id: again.id, duplicate: true };
    return { ok: false, error: "Could not save that link." };
  }
  return { ok: true, id, duplicate: false };
}

export function addDeskFile(
  clientId: string,
  section: string,
  label: string,
  file: ClassifiedDeskFile,
  filename: string
): { ok: true; id: string } | { ok: false; error: string } {
  if (!getRevClient(clientId)) return { ok: false, error: "Unknown client." };
  if (!isSection(section)) return { ok: false, error: "Unknown section." };
  const id = nanoid(12);
  const stored = `${id}.${file.ext}`;
  if (!writeDeskFile(clientId, stored, file.data)) {
    return { ok: false, error: "Could not store that file." };
  }
  const ts = nowIso();
  const name = clip(label, LABEL_MAX) || clip(filename, LABEL_MAX) || "File";
  getDb()
    .prepare(
      `INSERT INTO client_desk_entries
        (id, client_id, section, kind, label, body, url_key, stored_name, mime, created_at, updated_at)
       VALUES (?, ?, ?, 'file', ?, ?, '', ?, ?, ?, ?)`
    )
    .run(id, clientId, section, name, clip(filename, 180) || name, stored, file.mime, ts, ts);
  return { ok: true, id };
}

export function deleteDeskEntry(
  clientId: string,
  entryId: string
): { ok: true } | { ok: false; error: string } {
  const row = getDb()
    .prepare(`SELECT * FROM client_desk_entries WHERE id = ? AND client_id = ?`)
    .get(entryId, clientId) as EntryRow | undefined;
  if (!row) return { ok: false, error: "That attachment is gone." };
  if (row.kind === "file" && row.stored_name) removeDeskFile(clientId, row.stored_name);
  getDb().prepare(`DELETE FROM client_desk_entries WHERE id = ?`).run(row.id);
  return { ok: true };
}

export function openDeskFile(
  clientId: string,
  entryId: string
): { buffer: Buffer; mime: string; inline: boolean; filename: string } | null {
  const row = getDb()
    .prepare(
      `SELECT body, stored_name, mime FROM client_desk_entries
        WHERE id = ? AND client_id = ? AND kind = 'file'`
    )
    .get(entryId, clientId) as
    | { body: string; stored_name: string; mime: string }
    | undefined;
  if (!row?.stored_name) return null;
  const file = readDeskFile(clientId, row.stored_name);
  if (!file) return null;
  return { ...file, filename: row.body || "file" };
}

export function saveBrandFields(
  clientId: string,
  input: { colors?: string; fonts?: string }
): { ok: true } | { ok: false; error: string } {
  if (!getRevClient(clientId)) return { ok: false, error: "Unknown client." };
  const patch: { colors?: string; fonts?: string } = {};
  if (input.colors !== undefined) patch.colors = clip(String(input.colors), 500);
  if (input.fonts !== undefined) patch.fonts = clip(String(input.fonts), 500);
  if (!Object.keys(patch).length) return { ok: false, error: "Nothing to save." };
  const saved = saveAccountBrandGuidelines(clientId, patch);
  if (!saved) return { ok: false, error: "Could not save the brand guide." };
  return { ok: true };
}

export function addInspiration(
  clientId: string,
  input: { url?: string; note?: string; image?: ClassifiedDeskFile | null }
): { ok: true; id: string } | { ok: false; error: string } {
  if (!getRevClient(clientId)) return { ok: false, error: "Unknown client." };
  const note = clip(input.note || "", NOTE_MAX);
  const ts = nowIso();
  const id = nanoid(12);
  if (input.image) {
    const stored = `${id}.${input.image.ext}`;
    if (!writeDeskFile(clientId, stored, input.image.data)) {
      return { ok: false, error: "Could not store that image." };
    }
    getDb()
      .prepare(
        `INSERT INTO client_desk_inspiration
          (id, client_id, kind, url, stored_name, mime, note, created_at)
         VALUES (?, ?, 'image', '', ?, ?, ?, ?)`
      )
      .run(id, clientId, stored, input.image.mime, note, ts);
    return { ok: true, id };
  }
  const href = cleanDeskUrl(input.url || "");
  if (!href) return { ok: false, error: "Add an image or a link." };
  getDb()
    .prepare(
      `INSERT INTO client_desk_inspiration
        (id, client_id, kind, url, stored_name, mime, note, created_at)
       VALUES (?, ?, ?, ?, '', '', ?, ?)`
    )
    .run(id, clientId, imageUrl(href) ? "image" : "link", href, note, ts);
  return { ok: true, id };
}

export function deleteInspiration(
  clientId: string,
  itemId: string
): { ok: true } | { ok: false; error: string } {
  const row = getDb()
    .prepare(`SELECT stored_name FROM client_desk_inspiration WHERE id = ? AND client_id = ?`)
    .get(itemId, clientId) as { stored_name: string } | undefined;
  if (!row) return { ok: false, error: "That item is gone." };
  if (row.stored_name) removeDeskFile(clientId, row.stored_name);
  getDb().prepare(`DELETE FROM client_desk_inspiration WHERE id = ?`).run(itemId);
  return { ok: true };
}

export function openInspirationFile(
  clientId: string,
  itemId: string
): { buffer: Buffer; mime: string } | null {
  const row = getDb()
    .prepare(
      `SELECT stored_name FROM client_desk_inspiration
        WHERE id = ? AND client_id = ? AND kind = 'image'`
    )
    .get(itemId, clientId) as { stored_name: string } | undefined;
  if (!row?.stored_name) return null;
  const file = readDeskFile(clientId, row.stored_name);
  if (!file) return null;
  return { buffer: file.buffer, mime: file.mime };
}

export type DesignPreview = {
  title: string;
  campaignTitle: string;
  kind: string;
  html: string;
  interactive: boolean;
  href: string;
};

export function loadDesignPreview(clientId: string, emailId: string): DesignPreview | null {
  const client = getRevClient(clientId);
  if (!client) return null;
  const family = accountFamily(client);
  const row = getDb()
    .prepare(
      `SELECT e.id, e.title, e.kind, e.html_content, e.body_format, e.media_url,
              c.id AS campaign_id, c.title AS campaign_title, c.client_id, c.client_name,
              c.archived_at
         FROM campaign_emails e
         JOIN campaigns c ON c.id = e.campaign_id
        WHERE e.id = ?`
    )
    .get(emailId) as
    | {
        id: string;
        title: string;
        kind: string;
        html_content: string;
        body_format: string | null;
        media_url: string | null;
        campaign_id: string;
        campaign_title: string;
        client_id: string | null;
        client_name: string;
        archived_at: string | null;
      }
    | undefined;
  if (!row || row.archived_at) return null;
  const owned =
    (row.client_id && family.ids.includes(row.client_id)) ||
    family.names.some((name) => name.trim().toLowerCase() === (row.client_name || "").trim().toLowerCase()) ||
    family.names.some((name) => sameLifecycleAccount(name, row.client_name || ""));
  if (!owned) return null;
  const rendered = renderAssetDoc({
    kind: (row.kind || "email") as AssetKind,
    html_content: row.html_content,
    body_format: (row.body_format || "html") as BodyFormat,
    media_url: row.media_url,
  });
  return {
    title: row.title || row.campaign_title,
    campaignTitle: row.campaign_title,
    kind: row.kind || "email",
    html: rendered.html,
    interactive: rendered.interactive,
    href: `/admin/campaigns/${row.campaign_id}`,
  };
}

export function renderDeskMarkdown(source: string): string {
  return mdToHtml(source || "");
}

export type DeskImportLink = { label?: string; url?: string };
export type DeskImportEntry = {
  client?: string;
  brand_guide?: DeskImportLink[];
  strategy?: DeskImportLink[];
  questionnaire?: DeskImportLink[];
};

export type DeskImportResult = {
  matched: Array<{
    client: string;
    clientId: string;
    clientName: string;
    added: { brand_guide: number; strategy: number; questionnaire: number };
  }>;
  skipped: Array<{ client: string; section?: string; url?: string; reason: string }>;
  unmatched: string[];
};

function linkList(value: unknown): DeskImportLink[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item) => item && typeof item === "object") as DeskImportLink[];
}

export function parseDeskImportBody(
  body: unknown
): { ok: true; entries: DeskImportEntry[] } | { ok: false; error: string } {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: 'Send { "confirm": "import", "entries": [ ... ] }.' };
  }
  const record = body as { confirm?: unknown; entries?: unknown };
  if (record.confirm !== "import") {
    return { ok: false, error: 'Confirm with "import" before this runs.' };
  }
  if (!Array.isArray(record.entries)) {
    return { ok: false, error: "entries must be a list." };
  }
  const entries: DeskImportEntry[] = [];
  for (const item of record.entries) {
    if (!item || typeof item !== "object") continue;
    const row = item as DeskImportEntry;
    entries.push({
      client: typeof row.client === "string" ? row.client : "",
      brand_guide: linkList(row.brand_guide),
      strategy: linkList(row.strategy),
      questionnaire: linkList(row.questionnaire),
    });
  }
  return { ok: true, entries };
}

/**
 * Match each row to one client and add its links. A second run with the same
 * URL does not insert another row. This does not run from migrate() or startup.
 */
export function importClientDeskLinks(entries: DeskImportEntry[]): DeskImportResult {
  const clients = listRevClients(true, { includeArchived: true });
  const byKey = new Map<string, RevClient[]>();
  for (const client of clients) {
    const key = normalizeClientMatchKey(client.name);
    if (!key) continue;
    const list = byKey.get(key) || [];
    list.push(client);
    byKey.set(key, list);
  }

  const result: DeskImportResult = { matched: [], skipped: [], unmatched: [] };
  for (const entry of entries) {
    const inputName = (entry.client || "").trim();
    if (!inputName) {
      result.skipped.push({ client: "", reason: "Missing client name." });
      continue;
    }
    const key = normalizeClientMatchKey(inputName);
    const found = key ? byKey.get(key) || [] : [];
    if (found.length === 0) {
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
    const added = { brand_guide: 0, strategy: 0, questionnaire: 0 };
    for (const [field, section] of Object.entries(IMPORT_SECTION) as Array<
      [keyof typeof added, DeskSection]
    >) {
      const links = entry[field] || [];
      for (const link of links) {
        const url = typeof link.url === "string" ? link.url : "";
        const label = typeof link.label === "string" ? link.label : "";
        const saved = addDeskLink(client.id, section, label, url);
        if (!saved.ok) {
          result.skipped.push({
            client: inputName,
            section: field,
            url,
            reason: saved.error,
          });
          continue;
        }
        if (saved.duplicate) {
          result.skipped.push({
            client: inputName,
            section: field,
            url,
            reason: "Already on the client.",
          });
          continue;
        }
        added[field] += 1;
      }
    }
    result.matched.push({
      client: inputName,
      clientId: client.id,
      clientName: client.name,
      added,
    });
  }
  return result;
}

export function acceptDeskUpload(
  bytes: Buffer,
  mime: string,
  filename: string
): ClassifiedDeskFile | null {
  return classifyDeskFile(bytes, mime, filename);
}

export function acceptInspirationUpload(bytes: Buffer): ClassifiedDeskFile | null {
  return classifyInspirationImage(bytes);
}

