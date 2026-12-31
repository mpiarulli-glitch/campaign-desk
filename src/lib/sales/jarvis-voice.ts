export const JARVIS_VOICE_NAME = "JARVIS UK";
export const JARVIS_VOICE_MAX_CHARS = 400;

export function clipVoiceLine(text: string) {
  return text.replace(/\s+/g, " ").trim().slice(0, JARVIS_VOICE_MAX_CHARS);
}
