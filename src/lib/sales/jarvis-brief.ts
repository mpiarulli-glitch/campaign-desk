import {
  COMPANY_ANNUAL_REVENUE_TARGET,
  type Metrics,
  type SalesRow,
  type YearToDate,
} from "./model";

export type JarvisPanel =
  | "pace"
  | "won"
  | "pipeline"
  | "dials"
  | "discovery"
  | "reps"
  | "close";

export type JarvisBeat = {
  panel: JarvisPanel;
  line: string;
};

export type SalesBriefInput = {
  rangeLabel: string;
  viewLabel: string;
  fullContract: boolean;
  current: Metrics;
  previous: Metrics;
  rows: SalesRow[];
  yearToDate: YearToDate | null;
  callsReady: boolean;
  dealsReady: boolean;
  meetingsReady: boolean;
};

const money = (value: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(value);

const count = (value: number) => value.toLocaleString("en-US");

function deltaPhrase(current: number, previous: number) {
  if (!previous && !current) return "flat against the prior period";
  if (!previous) return "up from zero in the prior period";
  const change = ((current - previous) / previous) * 100;
  const rounded = Math.abs(change).toFixed(0);
  if (Math.abs(change) < 1) return "about even with the prior period";
  return `${change > 0 ? "up" : "down"} ${rounded} percent from the prior period`;
}

function rate(part: number, whole: number) {
  if (!whole) return null;
  return `${((part / whole) * 100).toFixed(0)} percent`;
}

function wonValue(row: SalesRow, fullContract: boolean) {
  return fullContract ? row.current.wonContractValue : row.current.wonValue;
}

export function winCallout(input: {
  name: string;
  value: number;
  months: number | null;
  fullContract: boolean;
  preview?: boolean;
}) {
  const amount =
    input.fullContract && input.months ? input.value * input.months : input.value;
  const money = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(amount);
  const who = input.name || "The team";
  const deal = input.preview
    ? `Celebration preview. ${who} closes a deal for ${money}.`
    : `${who} just closed a deal for ${money}.`;
  return `${deal} One step closer to ten million.`;
}

export function isWakePhrase(text: string) {
  const said = text.toLowerCase().replace(/[^a-z\s]/g, " ");
  return (
    /\bwake up\b/.test(said) ||
    /\bhey jarvis\b/.test(said) ||
    /\bjarvis\b/.test(said) ||
    /\bdaddy s home\b/.test(said) ||
    /\bdaddys home\b/.test(said)
  );
}

export function buildSalesBriefing(input: SalesBriefInput): JarvisBeat[] {
  const basis = input.fullContract ? "full contract value" : "opportunity value";
  const beats: JarvisBeat[] = [
    {
      panel: "pace",
      line: `Welcome back. Here is the MEG sales desk for ${input.viewLabel}, ${input.rangeLabel.toLowerCase()}.`,
    },
  ];

  if (input.yearToDate) {
    const ytd = input.fullContract
      ? input.yearToDate.wonContractValue
      : input.yearToDate.wonValue;
    const share = (ytd / COMPANY_ANNUAL_REVENUE_TARGET) * 100;
    const pace =
      share >= 100
        ? `past the ten million dollar goal at ${share.toFixed(0)} percent`
        : `${share.toFixed(1)} percent of the ten million dollar goal`;
    beats.push({
      panel: "pace",
      line: `Year to date, MEG has closed ${money(ytd)} in ${basis}, ${pace}, across ${count(input.yearToDate.wonCount)} won deals.`,
    });
  } else {
    beats.push({
      panel: "pace",
      line: "Year-to-date progress toward the ten million dollar goal is not available yet.",
    });
  }

  if (input.dealsReady) {
    beats.push({
      panel: "won",
      line: `In this period the team won ${money(input.current.wonValue)} across ${count(input.current.wonCount)} deals, ${deltaPhrase(input.current.wonValue, input.previous.wonValue)}.`,
    });
    beats.push({
      panel: "pipeline",
      line: `Open pipeline stands at ${money(input.current.openValue)} across ${count(input.current.openCount)} deals.`,
    });
  } else {
    beats.push({
      panel: "won",
      line: "Won value and pipeline are unavailable until the opportunity sync is mapped.",
    });
  }

  if (input.callsReady) {
    const answer = rate(input.current.answers, input.current.dials);
    beats.push({
      panel: "dials",
      line: `Outbound activity is ${count(input.current.dials)} dials and ${count(input.current.answers)} answered calls${answer ? `, a ${answer} answer rate` : ""}, ${deltaPhrase(input.current.dials, input.previous.dials)} on dials.`,
    });
  } else {
    beats.push({
      panel: "dials",
      line: "Call activity is unavailable for this view.",
    });
  }

  if (input.meetingsReady && input.current.booked !== null) {
    const show = rate(input.current.shows || 0, input.current.elapsedMeetings || 0);
    const article = show?.startsWith("8") ? "an" : "a";
    beats.push({
      panel: "discovery",
      line: `Discovery meetings booked: ${count(input.current.booked)}${show ? `, with ${article} ${show} show rate on meetings that already have an outcome` : ""}.`,
    });
  } else {
    beats.push({
      panel: "discovery",
      line: "Discovery meeting counts are unavailable for this view.",
    });
  }

  const ranked = [...input.rows].sort(
    (a, b) => wonValue(b, input.fullContract) - wonValue(a, input.fullContract),
  );
  const leader = ranked[0];
  if (leader && input.dealsReady) {
    const leaderWon = wonValue(leader, input.fullContract);
    beats.push({
      panel: "reps",
      line:
        leaderWon > 0
          ? `${leader.rep.name} leads the board with ${money(leaderWon)} won.`
          : `No rep has a won deal in this period yet. ${leader.rep.name} is first on the roster view.`,
    });
  }

  beats.push({
    panel: "close",
    line: "Ask me about pipeline, dials, discovery, or a rep by name.",
  });
  return beats;
}

export function answerSalesQuestion(
  question: string,
  input: SalesBriefInput,
): JarvisBeat[] {
  const q = question.toLowerCase();
  if (!q.trim() || isWakePhrase(q) || /\b(brief|status|how are we|rundown|metrics|sales)\b/.test(q)) {
    return buildSalesBriefing(input);
  }

  const rep = input.rows.find((row) => {
    const first = row.rep.name.split(" ")[0]?.toLowerCase() || "";
    return q.includes(row.rep.name.toLowerCase()) || (first.length > 2 && q.includes(first));
  });
  if (rep) {
    const won = wonValue(rep, input.fullContract);
    return [
      {
        panel: "reps",
        line: `${rep.rep.name}: ${count(rep.current.dials)} dials, ${count(rep.current.answers)} answered, ${money(won)} won, and ${money(rep.current.openValue)} still open.`,
      },
    ];
  }

  if (/\b(pipeline|open)\b/.test(q)) {
    return [
      {
        panel: "pipeline",
        line: input.dealsReady
          ? `Open pipeline is ${money(input.current.openValue)} across ${count(input.current.openCount)} deals.`
          : "Open pipeline is unavailable right now.",
      },
    ];
  }
  if (/\b(dials?|calls?|answers?|answered)\b/.test(q)) {
    return [
      {
        panel: "dials",
        line: input.callsReady
          ? `${count(input.current.dials)} outbound dials and ${count(input.current.answers)} answered calls.`
          : "Call activity is unavailable right now.",
      },
    ];
  }
  if (/\b(discover|meeting|show)\b/.test(q)) {
    return [
      {
        panel: "discovery",
        line:
          input.meetingsReady && input.current.booked !== null
            ? `${count(input.current.booked)} discovery meetings are booked in this period.`
            : "Discovery meetings are unavailable right now.",
      },
    ];
  }
  if (/\b(won|revenue|closed|goal|10m|ten million|pace)\b/.test(q)) {
    const ytd = input.yearToDate
      ? input.fullContract
        ? input.yearToDate.wonContractValue
        : input.yearToDate.wonValue
      : null;
    return [
      {
        panel: "pace",
        line:
          ytd === null
            ? "Year-to-date won value is unavailable right now."
            : `MEG is at ${money(ytd)} year to date, against the ten million dollar goal. This period's won value is ${money(input.current.wonValue)}.`,
      },
    ];
  }

  return [
    {
      panel: "close",
      line: "I can brief the desk, or answer about pipeline, dials, discovery meetings, won value, or a rep by name.",
    },
  ];
}
