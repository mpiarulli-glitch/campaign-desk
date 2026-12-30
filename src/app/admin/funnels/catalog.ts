const urls = [
  "repipe.pirrepipe.com",
  "holiday.pirrepipe.com/penny-holiday-rescue",
  "elnino.ecoworkz.net",
  "ad.luxurioushvacinc.com",
  "cash.back.pacificcoastgeneration.com",
  "offers.bluuconstruction.com/project-clarity-package",
  "ad.floorcodesign.com",
  "buy-gold.loodahousepawn.com",
  "offers.blacksblinds.com",
  "hrinnovatorsgroup.com/get-free-risk-snapshot",
  "superiorpatios.com/custom-patio-covers",
  "gameday.hendosbarrelhouse.com",
];
const widget = "https://api.leadconnectorhq.com/widget/";
export type Step = {
  name: string;
  url: string;
  shot?: number;
  detail?: boolean;
};
const challenge =
  "Security check blocked the preview. Open the page in your browser to verify it.";
function entry(
  id: number,
  client: string,
  title: string,
  idea: string,
  next?: string,
  target = "",
  warning = "",
  alternate?: Step,
) {
  const url = "https://" + urls[id];
  const steps: Step[] = [
    { name: "Landing page", url, shot: warning ? undefined : id },
  ];
  if (next)
    steps.push({
      name: next,
      url: target.startsWith("#") ? url + target : target,
      shot: id,
      detail: true,
    });
  if (alternate) steps.push(alternate);
  return { id, client, title, idea, steps, warning };
}
export const catalog = [
  entry(
    0,
    "Pipe It Right",
    "20% off repiping",
    "Try one consistent quote button label throughout the page. Measure quote requests per visitor.",
    "Quote form",
    "#quote",
  ),
  entry(
    1,
    "Pipe It Right",
    "Penny Holiday Rescue",
    "Check the holiday promotion dates and confirm the offer is still available.",
    undefined,
    "",
    challenge,
  ),
  entry(
    2,
    "Ecoworkz",
    "El Niño winter sale",
    "Compare estimates started with estimates completed after the project picker.",
    "Project selection",
    "#estimate",
    "",
    {
      name: "Alternate · Book a visit",
      url: "https://elnino.ecoworkz.net/book",
      shot: 12,
    },
  ),
  entry(
    3,
    "Luxurious HVAC",
    "HVAC offer",
    "Verify ad traffic reaches the offer before testing headline changes.",
    undefined,
    "",
    challenge,
  ),
  entry(
    4,
    "Pacific Coast Generation",
    "$1,500 solar cash back",
    "Put cash back eligibility beside the quote button. Track qualified quotes.",
    "Solar quote",
    "#quote-form",
  ),
  entry(
    5,
    "BLuu Construction",
    "Project Clarity Package",
    "Show call length and what the homeowner gets before asking them to book.",
    "Discovery call",
    widget + "booking/Yz9fkKIFk53ngrXa2luw",
  ),
  entry(
    6,
    "FloorCo Design",
    "Kitchen & bath packages",
    "Test showing package inclusions before visitors choose a project.",
    "Project selection",
    "#estimate",
  ),
  entry(
    7,
    "Looda House Pawn",
    "Sell your gold",
    "Test a short explanation of how gold is valued above the form.",
    "Quote form",
    "#get-quote-form",
  ),
  entry(
    8,
    "Black’s Blinds",
    "Holiday window treatments",
    "Ask about the project before collecting contact details. Compare completed estimates.",
    "Contact details",
    "#estimate",
  ),
  entry(
    9,
    "HR Innovator Group",
    "Free risk snapshot",
    "Preview a sample finding above the form to clarify what the snapshot includes.",
    "Snapshot form",
    widget + "form/pKS7CCRlikJ0o4aWCauy",
  ),
  entry(
    10,
    "Superior Patios",
    "Custom patio covers",
    "Check the ad destination and redirect before measuring conversion.",
    undefined,
    "",
    "The supplied URL returned 404. Verify the alternative before changing ads.",
    {
      name: "Alternative · Installation",
      url: "https://superiorpatios.com/services/patio-cover-installation/",
      shot: 13,
    },
  ),
  entry(
    11,
    "Hendo’s Barrel House",
    "Game day",
    "Test a reservation button beside the game schedule. Track completed bookings separately from clicks.",
    undefined,
    "",
    "",
    {
      name: "Reserve on OpenTable",
      url: "https://www.opentable.com/r/hendo-temecula",
    },
  ),
];
export const stages = ["Idea", "Testing", "Complete"];
export function blank() {
  return { stage: "Idea", notes: "", counts: ["", "", "", ""] };
}
export type Work = {
  extra: { name: string; url: string }[];
  tests: Record<number, ReturnType<typeof blank>>;
  version: number;
};
export function rate(a: string, b: string) {
  return a && b && Number(a) > 0 && Number(b) <= Number(a)
    ? (100 * Number(b)) / Number(a)
    : null;
}
export function valid(w: Work, base: number) {
  if (
    !Number.isSafeInteger(w.version) ||
    w.version < 0 ||
    !Array.isArray(w.extra) ||
    w.extra.length > 30 ||
    !w.tests ||
    typeof w.tests !== "object"
  )
    return false;
  return (
    w.extra.every(
      (s) =>
        s &&
        typeof s.name === "string" &&
        s.name.trim() &&
        s.name.length <= 60 &&
        typeof s.url === "string" &&
        s.url.length <= 2048 &&
        /^https:\/\//.test(s.url) &&
        URL.canParse(s.url) &&
        !new URL(s.url).username &&
        !new URL(s.url).password,
    ) &&
    Object.entries(w.tests).every(
      ([i, t]) =>
        /^\d+$/.test(i) &&
        +i < base + w.extra.length &&
        t &&
        stages.includes(t.stage) &&
        typeof t.notes === "string" &&
        t.notes.length <= 5000 &&
        Array.isArray(t.counts) &&
        t.counts.length === 4 &&
        t.counts.every(
          (x, j, c) =>
            typeof x === "string" &&
            /^\d{0,10}$/.test(x) &&
            (!(j % 2) || !x || rate(c[j - 1], x) !== null),
        ),
    )
  );
}
