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
  return offer;
}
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
  const lines = [
    [`Tired of ${pain}?`, shots[1], pain],
    [`${who}, this one’s for you.`, "Look into the lens", who],
    [`${item}. ${deal}. ${time}.`, shots[5], deal],
    [`Want ${dream}?`, shots[4], dream],
    [
      p ? `Watch us make ${item}.` : `Here’s how we tackle ${pain}.`,
      shots[3],
      item,
    ],
    [`What if you could skip ${pain}?`, "Start with a reaction", pain],
    [
      p ? `Before you buy, look at this.` : `Before you book, ask about this.`,
      shots[2],
      bonus,
    ],
    [`Here’s what ${deal} gets you.`, "Reveal the offer", deal],
    [`What’s different about ${brand}?`, shots[0], brand],
    [
      p ? `Take a closer look at ${item}.` : `Need ${item}? Here’s the plan.`,
      shots[1],
      item,
    ],
  ];
  const bodies = [
    [
      `For ${who} who want ${dream}, ${brand} offers ${item} for ${deal} ${time}. You also get ${bonus}, with ${risk}.`,
      shots[4],
      dream,
    ],
    [
      `If ${pain} sounds familiar, ${p ? "try" : "schedule"} ${item} with ${brand}. Get closer to ${dream} with ${bonus}. It’s ${deal} ${time}, with ${risk}.`,
      shots[3],
      bonus,
    ],
    [
      `Here’s what’s included at ${brand}. ${item}, plus ${bonus}, for ${deal} ${time}. Our goal is ${dream}. And you get ${risk}.`,
      shots[5],
      risk,
    ],
  ];
  const ends = [
    action,
    `Ready? ${action}.`,
    `${action} ${time}.`,
    `Want ${dream}? ${action}.`,
    `Get ${item} for ${deal}. ${action}.`,
    `Remember, you get ${bonus}. ${action}.`,
    `${who}, ${action}.`,
    `With ${risk}, why wait? ${action}.`,
    `${p ? "Try" : "Choose"} ${brand}. ${action}.`,
    `Let’s get started. ${action}.`,
  ];
  return {
    client: v("client"),
    item,
    shots,
    groups: [
      lines,
      bodies,
      ends.map((t) => [
        t,
        p ? "Show the product and point down" : "Face camera and point down",
        action,
      ]),
    ].map((rows, g) =>
      rows.map(([line, camera, text], i) => ({
        line,
        camera,
        text,
        label: ["Hook", "Body", "CTA"][g] + " " + (i + 1),
        timing: ["5 sec", "", "Hold 2 sec after"][g],
      })),
    ),
  };
}
export type Sheet = ReturnType<typeof script>;
