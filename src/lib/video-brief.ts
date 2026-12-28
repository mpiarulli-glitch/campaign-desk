export type Brief = { offer: string; audience: string; reasons: string[] };
export type Plan = {
  source: "AI" | "Template";
  hooks: {
    title: string;
    framing: string;
    visual: string;
    spoken: string;
    overlay: string;
  }[];
  bodies: string[];
  ctas: string[];
  shots: string[];
};
function value(x: unknown, max = 900) {
  if (typeof x !== "string" || !x.trim() || x.length > max)
    throw Error("Invalid script field");
  return x.trim();
}
function list<T>(items: T[], length: number) {
  if (!Array.isArray(items) || items.length !== length)
    throw Error("Incomplete script");
  return Array.from(items);
}
export function parseBrief(input: Brief): Brief {
  if (
    !Array.isArray(input.reasons) ||
    !input.reasons.length ||
    input.reasons.length > 10
  )
    throw Error("Add 1–10 angles");
  return {
    offer: value(input.offer, 8000),
    audience: value(input.audience, 1200),
    reasons: Array.from(input.reasons, (x) => value(x, 240)),
  };
}
export function parsePlan(p: Plan, source: Plan["source"]): Plan {
  const hooks = list(p.hooks, 10).map((h) => ({
    title: value(h.title, 100),
    framing: value(h.framing, 100),
    visual: value(h.visual),
    spoken: value(h.spoken),
    overlay: value(h.overlay),
  }));
  const bodies = list(p.bodies, 3).map((x) => value(x)),
    ctas = list(p.ctas, 10).map((x) => value(x)),
    shots = list(p.shots, 6).map((x) => value(x));
  for (const lines of [
    hooks.map((x) => x.visual),
    hooks.map((x) => x.spoken),
    bodies,
    ctas,
    shots,
  ])
    if (new Set(lines.map((x) => x.toLowerCase())).size !== lines.length)
      throw Error("Repeated script");
  return { source, hooks, bodies, ctas, shots };
}
import type { Offer } from "./video-script";
export function asBrief(o: Offer): Brief {
  if (o.brief) return o.brief;
  const offer = [
    o.client,
    o.item,
    o.deal,
    o.time,
    o.bonus,
    o.guarantee,
    o.action,
  ]
    .filter(Boolean)
    .join(" · ");
  return { offer, audience: o.audience, reasons: [o.pain] };
}
