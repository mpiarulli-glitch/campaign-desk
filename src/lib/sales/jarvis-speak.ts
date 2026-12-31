import { spawn } from "node:child_process";
import { access, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { clipVoiceLine } from "@/lib/sales/jarvis-voice";

export const JARVIS_XAI_VOICE = "leo";
export const JARVIS_PIPER_VOICE = "Northern English";

const VOICE_DIR = join(process.cwd(), ".jarvis-voice");
const PIPER_MODEL = join(VOICE_DIR, "en_GB-northern_english_male-medium.onnx");
const PIPER_CONFIG = join(VOICE_DIR, "en_GB-northern_english_male-medium.onnx.json");

export type SpokenLine = {
  bytes: Buffer;
  contentType: string;
  voice: string;
};

function run(command: string, args: string[], input?: string) {
  return new Promise<Buffer>((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["pipe", "pipe", "pipe"] });
    const chunks: Buffer[] = [];
    const errors: Buffer[] = [];
    child.stdout.on("data", (chunk) => chunks.push(chunk as Buffer));
    child.stderr.on("data", (chunk) => errors.push(chunk as Buffer));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve(Buffer.concat(chunks));
      else reject(new Error(Buffer.concat(errors).toString("utf8") || `${command} failed`));
    });
    if (input) child.stdin.end(input);
    else child.stdin.end();
  });
}

async function speakWithXai(text: string): Promise<SpokenLine | null> {
  const key = process.env.XAI_API_KEY;
  if (!key) return null;
  const response = await fetch("https://api.x.ai/v1/tts", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      text,
      voice_id: JARVIS_XAI_VOICE,
      language: "en",
      speed: 0.96,
      text_normalization: true,
      output_format: {
        codec: "mp3",
        sample_rate: 44100,
        bit_rate: 192000,
      },
    }),
  });
  if (!response.ok) return null;
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length < 200) return null;
  const contentType = response.headers.get("content-type") || "audio/mpeg";
  if (contentType.includes("json")) return null;
  return { bytes, contentType: contentType.includes("audio") ? contentType : "audio/mpeg", voice: "Leo" };
}

async function piperAvailable() {
  try {
    await access(PIPER_MODEL);
    await access(PIPER_CONFIG);
    return true;
  } catch {
    return false;
  }
}

async function speakWithPiper(text: string): Promise<SpokenLine | null> {
  if (!(await piperAvailable())) return null;
  await mkdir(VOICE_DIR, { recursive: true });
  const bytes = await run(
    "python3",
    [
      "-m",
      "piper",
      "-m",
      PIPER_MODEL,
      "-c",
      PIPER_CONFIG,
      "-f",
      "-",
      "--length-scale",
      "1.06",
    ],
    text,
  );
  if (bytes.length < 200) return null;
  return { bytes, contentType: "audio/wav", voice: JARVIS_PIPER_VOICE };
}

async function speakWithEspeak(text: string): Promise<SpokenLine> {
  const bytes = await run("espeak-ng", ["-v", "en-gb-x-rp", "-s", "142", "-p", "32", "--stdout", text]);
  return { bytes, contentType: "audio/wav", voice: "JARVIS UK" };
}

export async function speakJarvisLine(raw: string): Promise<SpokenLine> {
  const text = clipVoiceLine(raw);
  const xai = await speakWithXai(text).catch(() => null);
  if (xai) return xai;
  const piper = await speakWithPiper(text).catch(() => null);
  if (piper) return piper;
  return speakWithEspeak(text);
}
