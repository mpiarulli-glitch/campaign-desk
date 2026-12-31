// Downloads the local neural JARVIS voice used when the xAI voice is unavailable.
// The model is CC-BY-SA 4.0 (northern_english_male, OpenSLR 83). Keep it out of git.
import { createWriteStream } from "node:fs";
import { mkdir, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { spawnSync } from "node:child_process";

const root = join(process.cwd(), ".jarvis-voice");
const files = [
  {
    name: "en_GB-northern_english_male-medium.onnx",
    url: "https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_GB/northern_english_male/medium/en_GB-northern_english_male-medium.onnx",
    minBytes: 1_000_000,
  },
  {
    name: "en_GB-northern_english_male-medium.onnx.json",
    url: "https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_GB/northern_english_male/medium/en_GB-northern_english_male-medium.onnx.json",
    minBytes: 100,
  },
];

async function download(url, dest) {
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok || !res.body) throw new Error(`Could not download ${url}: ${res.status}`);
  await mkdir(dirname(dest), { recursive: true });
  await pipeline(res.body, createWriteStream(dest));
}

function piperReady() {
  const check = spawnSync("python3", ["-m", "piper", "--help"], { encoding: "utf8" });
  return check.status === 0;
}

if (!piperReady()) {
  const install = spawnSync(
    "python3",
    ["-m", "pip", "install", "--break-system-packages", "piper-tts>=1.5"],
    { stdio: "inherit" },
  );
  if (install.status !== 0 || !piperReady()) {
    throw new Error("Could not install the Piper voice engine.");
  }
}

await mkdir(root, { recursive: true });
for (const file of files) {
  const dest = join(root, file.name);
  const existing = await stat(dest).catch(() => null);
  if (existing && existing.size >= file.minBytes) continue;
  await download(file.url, dest);
  const saved = await stat(dest);
  if (saved.size < file.minBytes) throw new Error(`Downloaded ${file.name} is incomplete.`);
}

console.log("JARVIS neural voice is ready.");
