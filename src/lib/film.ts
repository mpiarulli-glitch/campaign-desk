export const kinds = [
  "Hook",
  "Body",
  "CTA",
  "Visual",
  "Overlay",
  "B-roll",
] as const;
export type Kind = (typeof kinds)[number];
export const spoken = (k: Kind) => k === "Hook" || k === "Body" || k === "CTA";
export type Clip = {
  kind: Kind;
  text: string;
  ads: string[];
  positions: number[];
  state: "To film" | "Got it" | "Retake";
  notes: { author: string; message: string; done: boolean }[];
};
export type Reel = {
  id: number;
  client: string;
  shoot: string;
  booking: string;
  version: number;
  token: string | null;
  clips: Clip[];
};
export type Booking = {
  id: string;
  client_id: string;
  send_date: string;
  send_time: string;
};
export const sampleAds = `Ad 1: Uneven cooling
Visual hook: Show the thermostat, then cut to the hottest room.
Hook 1: Why is this room always warmer than the rest?
Hook 2: Does your thermostat tell the whole story?
Body: If you’re dealing with uneven cooling, here’s what we put together for homeowners this week. At Summit HVAC, our AC tune-up is $99. That includes a filter check, and we’ll walk you through the pricing up front so you know exactly what to expect before you book.
CTA: Book your tune-up today.
B-roll: Technician checking a filter.

Ad 2: Upfront pricing
Visual hook: Lower a handwritten $99 card to reveal the technician.
Hook: What does a $99 tune-up actually include?
Body: Here’s what you get for $99 at Summit HVAC this week. We’re offering our AC tune-up, and we’re including a filter check in that price. You’ll also get upfront pricing, so you know what’s included before you choose a time that works for you.
CTA: Book your tune-up today.
B-roll: Technician checking a filter.`;
export function parseAds(raw: string) {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 60000)
    throw Error("Paste up to 60,000 characters.");
  const clips: Clip[] = [];
  let ad = "",
    pending: Clip | undefined;
  const names = new Set<string>();
  function finish() {
    if (!pending) return;
    if (!pending.text || pending.text.length > 3500)
      throw Error("Each clip needs 1–3,500 characters.");
    const clip = pending;
    const prior = clips.find(
      (x) => x.kind === clip.kind && x.text === clip.text,
    );
    if (!prior) clips.push(clip);
    else if (!prior.ads.includes(ad)) {
      prior.ads.push(ad);
      prior.positions.push(clip.positions[0]);
    }
    pending = undefined;
  }
  for (const [i, source] of raw.split(/\r?\n/).entries()) {
    const line = source
      .trim()
      .replace(/^(?:#{1,6}\s*|[-*•]\s+)/, "")
      .replace(/\*\*/g, "")
      .trim();
    if (!line || /^---+$/.test(line)) continue;
    const title = line.match(/^ad(?:\s+(\d+))?(?:\s*[:—–-]\s*(.*))?$/i);
    if (title) {
      finish();
      if (ad && !clips.some((c) => c.ads.includes(ad)))
        throw Error("Add clips under " + ad);
      ad = title[2]?.trim() || "Ad " + (title[1] || names.size + 1);
      if (names.has(ad) || ad.length > 140)
        throw Error("Give each ad a different short title.");
      names.add(ad);
      continue;
    }
    const match = line.match(
      /^(visual hook|visual|camera|on[- ]screen text|overlay|spoken hook|verbal hook|word hook|hook|body|cta|call to action|b[- ]?roll)(?:\s*#?\d+)?\s*[:–—-]\s*(.*)$/i,
    );
    if (match) {
      finish();
      if (!ad) {
        ad = "Ad 1";
        names.add(ad);
      }
      const label = match[1].toLowerCase();
      const kind: Kind = /visual|camera/.test(label)
        ? "Visual"
        : /overlay|screen/.test(label)
          ? "Overlay"
          : label.includes("hook")
            ? "Hook"
            : label === "body"
              ? "Body"
              : label.includes("roll")
                ? "B-roll"
                : "CTA";
      pending = {
        kind,
        text: match[2].trim(),
        ads: [ad],
        positions: [i],
        state: "To film",
        notes: [],
      };
    } else if (pending && !/^[\w ]{1,30}:/.test(line))
      pending.text = (pending.text + " " + line).trim();
    else
      throw Error(
        "Check line " +
          (i + 1) +
          ". Use Ad, Hook, Body, CTA, Visual, Overlay or B-roll followed by a colon.",
      );
  }
  finish();
  if (!clips.length || clips.length > 300)
    throw Error("Import 1–300 unique clips at a time.");
  for (const name of names)
    if (!clips.some((c) => c.ads.includes(name) && spoken(c.kind)))
      throw Error("Add at least one spoken take under " + name);
  return clips;
}
export type Change =
  | { type: "share" | "revoke" }
  | { type: "edit" | "note"; index: number; value: string }
  | { type: "state"; index: number; value: Clip["state"] }
  | { type: "resolve"; index: number; note: number };

export function ordered(clips: Clip[], ad: string) {
  if (!ad) return clips;
  const position = (c: Clip) => c.positions[c.ads.indexOf(ad)];
  return clips
    .filter((c) => c.ads.includes(ad))
    .sort((a, b) => position(a) - position(b));
}
