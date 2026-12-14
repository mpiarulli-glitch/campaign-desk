/**
 * Turn a pasted Google Docs or Drive link into a stable key and, when the
 * link is one of those hosts, an embeddable /preview URL.
 *
 * The key is what the bulk import uses so the same document pasted as /edit,
 * /preview, or with ?usp=sharing is one link. Other http(s) links fold to
 * host + path so a trailing slash does not create a second card.
 */

export type DrivePreview = {
  previewUrl: string;
  key: string;
};

const DOC = /\/document\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]+)/;
const SHEET = /\/spreadsheets\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]+)/;
const SLIDES = /\/presentation\/(?:u\/\d+\/)?d\/([a-zA-Z0-9_-]+)/;
const FILE = /\/file\/d\/([a-zA-Z0-9_-]+)/;
const TRACKING = ["usp", "utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"];

function parseHttpUrl(raw: string): URL | null {
  const text = (raw || "").trim();
  if (!text || text.length > 2000) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password) return null;
  return url;
}

function host(url: URL): string {
  return url.hostname.toLowerCase().replace(/^www\./, "");
}

function drivePreview(url: URL): DrivePreview | null {
  const name = host(url);
  const docs = name === "docs.google.com";
  const drive = name === "drive.google.com";
  if (!docs && !drive) return null;

  const pathAndQuery = `${url.pathname}${url.search}`;
  const doc = pathAndQuery.match(DOC);
  if (doc) {
    return {
      previewUrl: `https://docs.google.com/document/d/${doc[1]}/preview`,
      key: `gdoc:${doc[1]}`,
    };
  }
  const sheet = pathAndQuery.match(SHEET);
  if (sheet) {
    return {
      previewUrl: `https://docs.google.com/spreadsheets/d/${sheet[1]}/preview`,
      key: `gsheet:${sheet[1]}`,
    };
  }
  const slides = pathAndQuery.match(SLIDES);
  if (slides) {
    return {
      previewUrl: `https://docs.google.com/presentation/d/${slides[1]}/preview`,
      key: `gslides:${slides[1]}`,
    };
  }
  const file = pathAndQuery.match(FILE);
  if (file) {
    return {
      previewUrl: `https://drive.google.com/file/d/${file[1]}/preview`,
      key: `gdrive:${file[1]}`,
    };
  }
  if (drive) {
    const id = url.searchParams.get("id");
    if (id && /^[a-zA-Z0-9_-]+$/.test(id)) {
      return {
        previewUrl: `https://drive.google.com/file/d/${id}/preview`,
        key: `gdrive:${id}`,
      };
    }
  }
  return null;
}

/** Embed URL for a Google Docs or Drive file, or null when the link is something else. */
export function googleDrivePreviewUrl(raw: string): string | null {
  const url = parseHttpUrl(raw);
  if (!url) return null;
  return drivePreview(url)?.previewUrl ?? null;
}

/**
 * Stable identity for a link. Google files key off the document id.
 * Everything else keys off the host and path, without a fragment or the
 * usual share/campaign query params.
 */
export function deskUrlKey(raw: string): string | null {
  const url = parseHttpUrl(raw);
  if (!url) return null;
  const drive = drivePreview(url);
  if (drive) return drive.key;
  url.hash = "";
  for (const param of TRACKING) url.searchParams.delete(param);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const search = url.searchParams.toString();
  return `${host(url)}${path}${search ? `?${search}` : ""}`.toLowerCase();
}

/** The URL to store and open, trimmed, or null when it is not an http(s) link. */
export function cleanDeskUrl(raw: string): string | null {
  const url = parseHttpUrl(raw);
  if (!url) return null;
  return url.toString();
}
