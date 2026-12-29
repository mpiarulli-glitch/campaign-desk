import { parseBrief, parsePlan, type Brief, type Plan } from "./video-brief";
export const fields = {
  client: "Client name",
  item: "Service or product",
  deal: "Price or deal",
  time: "Timeframe",
  audience: "Target audience",
  pain: "Main pain point",
  dream: "Dream outcome",
  bonus: "Bonus or speed",
  guarantee: "Guarantee / risk reversal",
  brand: "Brand name",
  action: "CTA action",
  notes: "Internal notes (optional)",
};
export type Offer = Record<keyof typeof fields, string> & {
  kind: "Service" | "Product";
  wpm?: number;
  brief?: Brief;
  plan?: Plan;
  edits?: Record<string, string>;
};
export type Saved = {
  id: number;
  token: string;
  offer: Offer;
  version: number;
  mask: number;
};
export function clean(input: Offer): Offer {
  const offer = {
    kind: input.kind === "Product" ? "Product" : "Service",
  } as Offer;
  for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
    const value = input[key];
    if (
      typeof value !== "string" ||
      value.length > (key === "notes" ? 4000 : 180)
    )
      throw Error("Invalid offer");
    offer[key] = value.trim();
  }
  if (input.wpm !== undefined && readSpeeds.includes(input.wpm))
    offer.wpm = input.wpm;
  if (input.brief && input.plan) {
    offer.brief = parseBrief(input.brief);
    offer.plan = parsePlan(
      input.plan,
      input.plan.source === "AI" ? "AI" : "Template",
    );
  }
  if (input.edits) {
    offer.edits = {};
    for (let i = 0; i < 10; i++)
      for (let j = 0; j < parts.length; j++) {
        const k = partKey(i, j),
          value = input.edits[k];
        if (value === undefined) continue;
        if (typeof value !== "string" || value.length > 900)
          throw Error("Invalid edit");
        if (value.trim()) offer.edits[k] = value.trim();
      }
  }
  return offer;
}
export const readSpeeds = [150, 180, 200];
export const defaultWpm = 180;
export const blank = clean({
  ...Object.fromEntries(Object.keys(fields).map((k) => [k, ""])),
  kind: "Service",
} as Offer);
export const examples: Offer[] = [
  {
    kind: "Service",
    client: "Summit HVAC",
    item: "AC tune-up",
    deal: "$99",
    time: "this week",
    audience: "homeowners",
    pain: "uneven cooling",
    dream: "a cooler home",
    bonus: "a filter check",
    guarantee: "upfront pricing",
    brand: "Summit HVAC",
    action: "Book your tune-up",
    notes: "",
  },
  {
    kind: "Product",
    client: "Pearl House",
    item: "brown sugar boba",
    deal: "two for $9",
    time: "this weekend",
    audience: "boba fans",
    pain: "watery tea",
    dream: "a rich, creamy sip",
    bonus: "extra pearls",
    guarantee: "a free remake if you’re unhappy",
    brand: "Pearl House",
    action: "Order your drinks",
    notes: "",
  },
];
// Estimate only the spoken body.
export function bodyTiming(line: string, wpm = defaultWpm) {
  const words = line.trim().split(/\s+/).filter(Boolean).length;
  const seconds = (words * 60) / wpm;
  const advice = seconds < 15 ? " · Expand" : seconds > 20 ? " · Trim" : "";
  return {
    words,
    seconds,
    advice,
    label: "~" + Number(seconds.toFixed(1)) + " sec",
  };
}
function fitBody(wpm: number, ...options: string[]) {
  const distance = (line: string) =>
    Math.abs(bodyTiming(line, wpm).seconds - 17.5);
  return options.sort((a, b) => distance(a) - distance(b))[0];
}
export function script(o: Offer) {
  const v = (k: keyof typeof fields) => o[k] || "[" + fields[k] + "]";
  const p = o.kind === "Product",
    item = v("item"),
    deal = v("deal"),
    time = v("time"),
    who = v("audience"),
    pain = v("pain"),
    dream = v("dream"),
    bonus = v("bonus"),
    risk = v("guarantee"),
    brand = v("brand"),
    action = v("action");
  const shots = p
    ? [
        "Package or storefront",
        "Product close-up",
        "Preparation in motion",
        "Texture or detail",
        "First use or taste",
        "Finished product with brand",
      ]
    : [
        "Location or vehicle",
        "Problem before work",
        "Tools and setup",
        "Service in progress",
        "Finished result",
        "Team with brand",
      ];
  // Each take opens on a visible action, before the presenter speaks.
  const lines = p
    ? [
        [
          `Tired of ${pain}?`,
          `Push the disappointing option out of frame. Slide ${item} into the same spot and punch in close.`,
          `Done with ${pain}?`,
        ],
        [
          `This one’s for you, ${who}.`,
          `Start with a hand covering the lens. Pull it away to reveal ${item} in use from the buyer’s point of view.`,
          `For ${who}`,
        ],
        [
          `${deal}. Here’s what you get.`,
          `Drop a handwritten price card into frame. Tilt up to show exactly what comes with ${item}.`,
          deal,
        ],
        [
          `Picture this. ${dream}.`,
          `Open on the most satisfying moment of using ${item}. Freeze at the payoff, then rewind to the start.`,
          dream,
        ],
        [
          `Watch the last step.`,
          `Film the finishing touch on ${item} in extreme close-up. Cut wide as the hands leave the frame.`,
          `How it comes together`,
        ],
        [
          `Which would you pick?`,
          `Split the screen. Show ${pain} on the left and a real demo of ${item} on the right. Move both sides at once.`,
          `Side by side`,
        ],
        [
          `There’s more. ${bonus}.`,
          `Set ${item} down, then slide a second card marked “${bonus}” out from behind it.`,
          bonus,
        ],
        [
          `Here’s what ${deal} looks like.`,
          `Shoot straight down. Snap your fingers and jump-cut from an empty surface to the full offer laid out.`,
          `${item} · ${deal}`,
        ],
        [
          `Can you spot the detail?`,
          `Start so close that the texture fills the screen. Pull back fast to reveal ${item} with the ${brand} label facing forward.`,
          brand,
        ],
        [
          `Ready to try ${item} ${time}?`,
          `Pass ${item} toward the lens until it fills the frame. Match-cut to someone catching it in a different setting.`,
          time,
        ],
      ]
    : [
        [
          `Tired of ${pain}?`,
          `Open tight on a real sign of ${pain}. Bring a finger into frame to point it out, then cut to the technician’s view.`,
          `Still dealing with ${pain}?`,
        ],
        [
          `${who}, look right here.`,
          `Start in the customer’s shoes. Swing the camera from the problem to the first tool used for ${item}.`,
          `For ${who}`,
        ],
        [
          `Here’s what ${deal} covers.`,
          `Hold a price card over the lens. Drop it to reveal the crew already performing the ${item}.`,
          `${item} · ${deal}`,
        ],
        [
          `Want ${dream}?`,
          `Lock the camera in place. Swipe a hand across the frame to cut from before to after the same job.`,
          dream,
        ],
        [
          `Watch what happens here.`,
          `Start mid-action on the most visible step of the ${item}. Speed up the process and stop on the result.`,
          item,
        ],
        [
          `See the difference?`,
          `Put real before and after readings or photos side by side. Circle the change with a bright marker.`,
          `Before / After`,
        ],
        [
          `We also include ${bonus}.`,
          `Check off ${item} on a clipboard. Peel back a sticky note to uncover the extra “${bonus}”.`,
          bonus,
        ],
        [
          `What do you get for ${deal}?`,
          `Film from overhead. Set down a tool for each included step in quick cuts, ending on a ${deal} card.`,
          deal,
        ],
        [
          `Here’s how ${brand} gets started.`,
          `Place the camera inside the tool case. Open the lid toward daylight and have the technician reach straight in.`,
          brand,
        ],
        [
          `Need ${item} ${time}?`,
          `Circle “${time}” on a calendar. Match-cut the circle to a close-up of the first step on site.`,
          time,
        ],
      ];
  const wpm = o.wpm ?? defaultWpm;
  const bodies = [
    [
      fitBody(
        wpm,
        `If you’re looking for ${dream} but keep running into ${pain}, this is for you. We put this offer together for ${who}. At ${brand}, you get our ${item} for ${deal} ${time}. That price includes ${bonus}. And before you ${p ? "order" : "book"}, you can count on ${risk}.`,
        `If you’re looking for ${dream}, here’s a quick look at what we put together for ${who}. At ${brand}, our ${item} comes with ${bonus}. The price is ${deal} ${time}, and you also get ${risk}.`,
        `Want ${dream}? At ${brand}, we’ve put together an offer for ${who}. Get our ${item} for ${deal} ${time}. That price includes ${bonus}, and you also get ${risk}.`,
        `For ${who} who want ${dream}, ${brand} is offering ${item} for ${deal} ${time}. That includes ${bonus} and ${risk}.`,
      ),
      shots[4],
      dream,
    ],
    [
      fitBody(
        wpm,
        `When you’re dealing with ${pain}, what you really want is ${dream}. So here’s what we’re offering at ${brand} ${time}. For ${deal}, you get our ${item}. We’ve included ${bonus} in that price, and we also offer ${risk} so you know what to expect.`,
        `If you’ve been dealing with ${pain}, you know how frustrating that can be. That’s why we put together this offer at ${brand}. You get our ${item} for ${deal} ${time}. That price also includes ${bonus}, plus ${risk}.`,
        `Tired of dealing with ${pain}? Here’s how we can help. At ${brand}, you can get our ${item} for ${deal} ${time}. We’ve also included ${bonus}, and you get ${risk}.`,
        `If ${pain} sounds familiar, try our ${item} at ${brand}. For ${deal} ${time}, you also get ${bonus} and ${risk}.`,
      ),
      shots[3],
      bonus,
    ],
    [
      fitBody(
        wpm,
        `What’s included in the price, and what do you get on top of that? At ${brand}, our ${item} is ${deal} ${time}. We’re including ${bonus} in that price. For ${who} looking for ${dream}, there’s one more part of the offer worth knowing about. You get ${risk}.`,
        `Let me walk you through exactly what you’re getting for ${deal} at ${brand} ${time}. First, there’s our ${item}. We’re also including ${bonus} in that price. And here’s one more thing to know before you ${p ? "order" : "book"}. You get ${risk}.`,
        `Here’s what ${deal} gets you at ${brand} ${time}. You start with our ${item}, and we include ${bonus} in that price. One more thing to know before you ${p ? "order" : "book"}. You get ${risk}.`,
        `At ${brand}, you get our ${item} plus ${bonus} for ${deal} ${time}. Before you ${p ? "order" : "book"}, remember that you also get ${risk}.`,
      ),
      shots[5],
      risk,
    ],
  ];
  const ends = [
    action,
    `Ready? ${action}.`,
    `${action} ${time}.`,
    `Want ${dream}? ${action}.`,
    `Get our ${item} for ${deal}. ${action}.`,
    `Remember, you get ${bonus}. ${action}.`,
    `Sound like you? ${action}.`,
    `With ${risk}, why wait? ${action}.`,
    `${p ? "Try" : "Choose"} ${brand}. ${action}.`,
    `Let’s get started. ${action}.`,
  ];
  return {
    client: v("client"),
    item,
    shots: o.plan?.shots ?? shots,
    groups: [
      lines,
      bodies,
      ends.map((t) => [
        t,
        p ? "Show the product and point down" : "Face camera and point down",
        action,
      ]),
    ].map((rows, g) =>
      rows.map(([line, camera, text], i) => {
        const hook = o.plan?.hooks[i];
        if (o.plan) {
          if (g === 0) {
            line = hook!.spoken;
            camera = hook!.visual;
            text = hook!.overlay;
          }
          if (g === 1) {
            line = o.plan.bodies[i];
            camera = o.plan.shots[i + 2];
            text = o.item;
          }
          if (g === 2) {
            line = o.plan.ctas[i];
            text = line;
          }
        }
        return {
          hook: g === 0,
          angle: g === 0 ? (hook?.title ?? angles[i][0]) : "",
          framing: g === 0 ? (hook?.framing ?? angles[i][p ? 1 : 2]) : "",
          line: o.edits?.[["spoken", "body", "cta"][g] + i] || line,
          camera: g === 0 ? o.edits?.["visual" + i] || camera : camera,
          text: g === 0 ? o.edits?.["overlay" + i] || text : text,
          label: ["Hook", "Body", "CTA"][g] + " " + (i + 1),
          timing:
            g === 1
              ? bodyTiming(o.edits?.["body" + i] || line, wpm).label
              : g === 0
                ? "5 sec"
                : "Hold 2 sec after",
        };
      }),
    ),
  };
}
export type Sheet = ReturnType<typeof script>;

export const angles = [
  ["Problem", "Close-up", "Close-up", 1, 0],
  ["Audience", "First person", "First person", 0, 6],
  ["Price reveal", "Tilt up", "Reveal", 2, 2],
  ["Outcome", "Reverse shot", "Locked frame", 0, 3],
  ["Process", "Macro", "Time-lapse", 2, 4],
  ["Proof", "Split screen", "Side by side", 1, 1],
  ["Bonus", "Tabletop", "Overhead", 2, 5],
  ["Value", "Overhead", "Overhead", 2, 7],
  ["Brand", "Pull back", "Inside the case", 0, 8],
  ["Timing", "Match cut", "Match cut", 1, 9],
] as const;
export function suggestedMix(index: number) {
  const [, , , body, cta] = angles[index];
  return [index, body, cta];
}
export const parts = [
  "Visual hook",
  "Spoken hook",
  "On-screen text",
  "Body",
  "CTA",
] as const;
export type Review = {
  id: number;
  offer_id: number;
  angle: number;
  part: number;
  author: string;
  message: string;
  resolved: number;
  version: number;
};
export function partKey(i: number, part: number) {
  const [, body, cta] = suggestedMix(i);
  return part === 3
    ? "body" + body
    : part === 4
      ? "cta" + cta
      : ["visual", "spoken", "overlay"][part] + i;
}
