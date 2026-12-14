import fs from "node:fs";
import path from "node:path";

/**
 * Files the email team attaches on a client page.
 * Same place as the rest of the app's uploads: process.cwd()/data, which is
 * the Railway volume at /app/data when the app runs there.
 */

const DIR = "client-desk";
export const DESK_FILE_MAX_BYTES = 12 * 1024 * 1024;

const IMAGE_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};

export function clientDeskRoot(): string {
  return path.join(process.cwd(), "data", DIR);
}

function safeId(value: string): boolean {
  return /^[A-Za-z0-9_-]+$/.test(value);
}

export function deskFilePath(clientId: string, storedName: string): string | null {
  if (!safeId(clientId)) return null;
  if (!storedName || storedName.includes("..") || /[/\\]/.test(storedName)) return null;
  const root = path.join(clientDeskRoot(), clientId);
  const file = path.join(root, storedName);
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(file);
  if (resolved !== resolvedRoot && !resolved.startsWith(resolvedRoot + path.sep)) return null;
  return resolved;
}

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function looksLikeText(data: Buffer): boolean {
  const sample = data.subarray(0, 8000);
  if (sample.includes(0)) return false;
  const head = sample.toString("utf8").trimStart().slice(0, 80).toLowerCase();
  if (head.startsWith("<!doctype html") || head.startsWith("<html") || head.startsWith("<script")) {
    return false;
  }
  return true;
}

export type ClassifiedDeskFile = {
  mime: string;
  ext: string;
  data: Buffer;
  inline: boolean;
};

/** Accept images, PDF, Word, and plain text. Reject HTML and anything else. */
export function classifyDeskFile(
  data: Buffer,
  hintedMime = "",
  filename = ""
): ClassifiedDeskFile | null {
  if (!data.length || data.length > DESK_FILE_MAX_BYTES) return null;
  if (data.length >= PNG_SIG.length && data.subarray(0, PNG_SIG.length).equals(PNG_SIG)) {
    return { mime: "image/png", ext: "png", data, inline: true };
  }
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
    return { mime: "image/jpeg", ext: "jpg", data, inline: true };
  }
  if (
    data.length >= 12 &&
    data.toString("ascii", 0, 4) === "RIFF" &&
    data.toString("ascii", 8, 12) === "WEBP"
  ) {
    return { mime: "image/webp", ext: "webp", data, inline: true };
  }
  const gif = data.subarray(0, 6).toString("ascii");
  if (gif === "GIF87a" || gif === "GIF89a") {
    return { mime: "image/gif", ext: "gif", data, inline: true };
  }
  if (data.subarray(0, 5).toString("ascii") === "%PDF-") {
    return { mime: "application/pdf", ext: "pdf", data, inline: true };
  }
  if (data.length >= 4 && data[0] === 0x50 && data[1] === 0x4b && data[2] === 0x03 && data[3] === 0x04) {
    return {
      mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ext: "docx",
      data,
      inline: false,
    };
  }
  if (
    data.length >= 8 &&
    data[0] === 0xd0 &&
    data[1] === 0xcf &&
    data[2] === 0x11 &&
    data[3] === 0xe0
  ) {
    return { mime: "application/msword", ext: "doc", data, inline: false };
  }
  const ext = path.extname(filename).slice(1).toLowerCase();
  const hinted = hintedMime.toLowerCase().split(";")[0].trim();
  const textHint =
    ext === "txt" ||
    ext === "md" ||
    ext === "markdown" ||
    hinted === "text/plain" ||
    hinted === "text/markdown";
  if (textHint && looksLikeText(data)) {
    return {
      mime: ext === "md" || ext === "markdown" || hinted === "text/markdown" ? "text/markdown" : "text/plain",
      ext: ext === "md" || ext === "markdown" ? "md" : "txt",
      data,
      inline: false,
    };
  }
  return null;
}

export function classifyInspirationImage(data: Buffer): ClassifiedDeskFile | null {
  const file = classifyDeskFile(data);
  if (!file || !file.mime.startsWith("image/")) return null;
  return file;
}

export function writeDeskFile(clientId: string, storedName: string, data: Buffer): boolean {
  const file = deskFilePath(clientId, storedName);
  if (!file) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, data);
  return true;
}

export function readDeskFile(
  clientId: string,
  storedName: string
): { buffer: Buffer; mime: string; inline: boolean } | null {
  const file = deskFilePath(clientId, storedName);
  if (!file || !fs.existsSync(file)) return null;
  const ext = path.extname(storedName).slice(1).toLowerCase();
  const buffer = fs.readFileSync(file);
  if (ext === "pdf") return { buffer, mime: "application/pdf", inline: true };
  if (IMAGE_MIME[ext]) return { buffer, mime: IMAGE_MIME[ext], inline: true };
  if (ext === "docx") {
    return {
      buffer,
      mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      inline: false,
    };
  }
  if (ext === "doc") return { buffer, mime: "application/msword", inline: false };
  if (ext === "md") return { buffer, mime: "text/markdown", inline: false };
  return { buffer, mime: "text/plain", inline: false };
}

export function removeDeskFile(clientId: string, storedName: string): void {
  const file = deskFilePath(clientId, storedName);
  if (!file) return;
  if (fs.existsSync(file)) fs.rmSync(file, { force: true });
}
