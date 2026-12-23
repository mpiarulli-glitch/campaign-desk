import type { RepFunnel } from "./funnel";
import { SALES_PIPELINE_IDS } from "./pipelines";
import {
  ROSTER,
  dateRange,
  midnight,
  pacificDay,
  shiftDay,
  yearToDate,
  type Appointment,
  type DateRange,
  type Deal,
  type Metrics,
  type Rep,
  type SalesData,
  type Task,
} from "./model";

export function salesDemoEnabled() {
  return (
    process.env.SALES_DASHBOARD_DEMO === "1" &&
    process.env.NODE_ENV !== "production"
  );
}

const USER_IDS: Record<string, string> = {
  luis: "demo-luis",
  jaycob: "demo-jaycob",
  lauren: "demo-lauren",
  jason: "demo-jason",
  chris: "demo-chris",
};

function reps(): Rep[] {
  return ROSTER.map((r) => ({ ...r, userId: USER_IDS[r.slug] }));
}

function metricsFor(
  slug: string,
  current: boolean,
): Metrics {
  const table: Record<
    string,
    {
      current: Omit<
        Metrics,
        | "agreementsSent"
        | "agreementsSigned"
        | "agreementSignRate"
        | "weeklyBooked"
        | "monthlyProposals"
        | "monthlyWonContractValue"
      >;
      previous: Omit<
        Metrics,
        | "agreementsSent"
        | "agreementsSigned"
        | "agreementSignRate"
        | "weeklyBooked"
        | "monthlyProposals"
        | "monthlyWonContractValue"
      >;
    }
  > = {
    luis: {
      current: {
        dials: 412,
        answers: 96,
        booked: 8,
        shows: 5,
        elapsedMeetings: 6,
        openValue: 186000,
        openCount: 7,
        wonValue: 120000,
        wonContractValue: 240000,
        wonMissingContract: 0,
        wonCount: 1,
        monthlyWon: 120000,
        monthlyWonCount: 1,
        monthlyBooked: 16,
      },
      previous: {
        dials: 388,
        answers: 81,
        booked: 6,
        shows: 4,
        elapsedMeetings: 5,
        openValue: 186000,
        openCount: 7,
        wonValue: 0,
        wonContractValue: 0,
        wonMissingContract: 0,
        wonCount: 0,
        monthlyWon: 0,
        monthlyWonCount: 0,
        monthlyBooked: 6,
      },
    },
    jaycob: {
      current: {
        dials: 356,
        answers: 74,
        booked: 11,
        shows: 7,
        elapsedMeetings: 8,
        openValue: 142000,
        openCount: 5,
        wonValue: 80000,
        wonContractValue: 160000,
        wonMissingContract: 0,
        wonCount: 1,
        monthlyWon: 80000,
        monthlyWonCount: 1,
        monthlyBooked: 18,
      },
      previous: {
        dials: 301,
        answers: 62,
        booked: 7,
        shows: 4,
        elapsedMeetings: 6,
        openValue: 142000,
        openCount: 5,
        wonValue: 40000,
        wonContractValue: 40000,
        wonMissingContract: 1,
        wonCount: 1,
        monthlyWon: 40000,
        monthlyWonCount: 1,
        monthlyBooked: 7,
      },
    },
    lauren: {
      current: {
        dials: 188,
        answers: 41,
        booked: 4,
        shows: 3,
        elapsedMeetings: 3,
        openValue: 36000,
        openCount: 3,
        wonValue: 20000,
        wonContractValue: 20000,
        wonMissingContract: 1,
        wonCount: 1,
        monthlyWon: 20000,
        monthlyWonCount: 1,
        monthlyBooked: 5,
      },
      previous: {
        dials: 164,
        answers: 33,
        booked: 3,
        shows: 2,
        elapsedMeetings: 3,
        openValue: 36000,
        openCount: 3,
        wonValue: 0,
        wonContractValue: 0,
        wonMissingContract: 0,
        wonCount: 0,
        monthlyWon: 0,
        monthlyWonCount: 0,
        monthlyBooked: 3,
      },
    },
    jason: {
      current: {
        dials: 0,
        answers: 0,
        booked: 2,
        shows: 1,
        elapsedMeetings: 1,
        openValue: 18000,
        openCount: 2,
        wonValue: 2500,
        wonContractValue: 15000,
        wonMissingContract: 0,
        wonCount: 1,
        monthlyWon: 2500,
        monthlyWonCount: 1,
        monthlyBooked: 2,
      },
      previous: {
        dials: 0,
        answers: 0,
        booked: 1,
        shows: 1,
        elapsedMeetings: 1,
        openValue: 18000,
        openCount: 2,
        wonValue: 0,
        wonContractValue: 0,
        wonMissingContract: 0,
        wonCount: 0,
        monthlyWon: 0,
        monthlyWonCount: 0,
        monthlyBooked: 1,
      },
    },
    chris: {
      current: {
        dials: 94,
        answers: 18,
        booked: null,
        shows: null,
        elapsedMeetings: null,
        openValue: 24000,
        openCount: 2,
        wonValue: 0,
        wonContractValue: 0,
        wonMissingContract: 0,
        wonCount: 0,
        monthlyWon: 0,
        monthlyWonCount: 0,
        monthlyBooked: null,
      },
      previous: {
        dials: 71,
        answers: 12,
        booked: null,
        shows: null,
        elapsedMeetings: null,
        openValue: 24000,
        openCount: 2,
        wonValue: 0,
        wonContractValue: 0,
        wonMissingContract: 0,
        wonCount: 0,
        monthlyWon: 0,
        monthlyWonCount: 0,
        monthlyBooked: null,
      },
    },
  };
  const metrics = current ? table[slug].current : table[slug].previous;
  const agreements: Record<
    string,
    { sent: number; signed: number; previousSent: number; previousSigned: number }
  > = {
    luis: { sent: 6, signed: 3, previousSent: 4, previousSigned: 2 },
    jaycob: { sent: 8, signed: 4, previousSent: 5, previousSigned: 2 },
    lauren: { sent: 3, signed: 1, previousSent: 2, previousSigned: 1 },
    jason: { sent: 0, signed: 0, previousSent: 0, previousSigned: 0 },
    chris: { sent: 2, signed: 1, previousSent: 1, previousSigned: 0 },
  };
  const row = agreements[slug];
  const sent = current ? row.sent : row.previousSent;
  const signed = current ? row.signed : row.previousSigned;
  const weekly: Record<string, number | null> = {
    luis: 4,
    jaycob: 6,
    lauren: 2,
    jason: 1,
    chris: null,
  };
  const monthlyProposals: Record<string, number> = {
    luis: 7,
    jaycob: 9,
    lauren: 4,
    jason: 1,
    chris: 3,
  };
  const monthlyWonContract: Record<string, { current: number; previous: number }> =
    {
      luis: { current: 1_440_000, previous: 0 },
      jaycob: { current: 960_000, previous: 480_000 },
      lauren: { current: 20_000, previous: 0 },
      jason: { current: 15_000, previous: 0 },
      chris: { current: 0, previous: 0 },
    };
  return {
    ...metrics,
    monthlyWonContractValue: current
      ? monthlyWonContract[slug].current
      : monthlyWonContract[slug].previous,
    weeklyBooked: weekly[slug],
    monthlyProposals: monthlyProposals[slug],
    agreementsSent: sent,
    agreementsSigned: signed,
    agreementSignRate: sent ? (signed / sent) * 100 : null,
  };
}

function demoFunnel(rep: Rep): RepFunnel {
  const table: Record<
    string,
    { strategy: number; wins: number; call: [number, number]; disc: [number, number]; win: [number, number] }
  > = {
    luis: { strategy: 4, wins: 1, call: [18, 6], disc: [6, 3], win: [3, 1] },
    jaycob: { strategy: 5, wins: 1, call: [16, 7], disc: [7, 4], win: [4, 1] },
    lauren: { strategy: 2, wins: 1, call: [9, 3], disc: [3, 2], win: [2, 1] },
    jason: { strategy: 1, wins: 0, call: [0, 0], disc: [1, 0], win: [0, 0] },
    chris: { strategy: 1, wins: 0, call: [6, 0], disc: [0, 0], win: [1, 0] },
  };
  const row = table[rep.slug];
  const rate = (from: number, progressed: number, reason: string | null) => ({
    from: reason ? null : from,
    progressed: reason ? null : progressed,
    percent: reason || !from ? null : (progressed / from) * 100,
    reason: reason || (from ? null : "No starting contacts in this period."),
  });
  const discoveryReason = rep.calendarId
    ? null
    : "Discovery calendar or data unavailable.";
  return {
    slug: rep.slug,
    strategyMeetings: row.strategy,
    wins: row.wins,
    rates: {
      callToDiscovery: rate(row.call[0], row.call[1], discoveryReason),
      discoveryToStrategy: rate(row.disc[0], row.disc[1], discoveryReason),
      strategyToWin: rate(row.win[0], row.win[1], null),
      agreementToSigned: (() => {
        const sent =
          rep.slug === "luis"
            ? 6
            : rep.slug === "jaycob"
              ? 8
              : rep.slug === "lauren"
                ? 3
                : rep.slug === "chris"
                  ? 2
                  : 0;
        const signed =
          rep.slug === "luis"
            ? 3
            : rep.slug === "jaycob"
              ? 4
              : rep.slug === "lauren" || rep.slug === "chris"
                ? 1
                : 0;
        return {
          from: sent,
          progressed: signed,
          percent: sent ? (signed / sent) * 100 : null,
          reason: sent ? null : "No agreements sent in this period.",
        };
      })(),
    },
    coverage: discoveryReason ? [discoveryReason] : [],
  };
}

function dailyFor(range: DateRange, roster: Rep[]) {
  return range.days.flatMap((day, i) =>
    roster.map((rep) => {
      const weekday = new Date(day + "T12:00:00Z").getUTCDay();
      const weekend = weekday === 0 || weekday === 6;
      const base =
        rep.slug === "luis"
          ? 28
          : rep.slug === "jaycob"
            ? 24
            : rep.slug === "lauren"
              ? 14
              : rep.slug === "jason"
                ? 0
                : 8;
      const dials = weekend ? Math.round(base * 0.15) : base + ((i * 3) % 7);
      return {
        day,
        rep: rep.slug,
        dials,
        answers: Math.round(dials * 0.22),
      };
    }),
  );
}

export function salesDemoDashboard(
  range: DateRange = dateRange("This Month"),
): SalesData {
  const roster = reps();
  const now = new Date();
  const today = pacificDay(now);
  const deals: Deal[] = [
    {
      id: "deal-1",
      name: "Northstar Dental",
      assignedTo: USER_IDS.luis,
      contactId: "c-1",
      pipelineId: SALES_PIPELINE_IDS[0],
      pipelineStageId: "stage-proposal",
      monetaryValue: 48000,
      status: "open",
    },
    {
      id: "deal-2",
      name: "Harbor Fitness",
      assignedTo: USER_IDS.jaycob,
      contactId: "c-2",
      pipelineId: SALES_PIPELINE_IDS[1],
      pipelineStageId: "stage-discovery",
      monetaryValue: 36000,
      status: "open",
    },
    {
      id: "deal-3",
      name: "Lumen Skin",
      assignedTo: USER_IDS.lauren,
      contactId: "c-3",
      pipelineId: SALES_PIPELINE_IDS[5],
      pipelineStageId: "stage-proposal",
      monetaryValue: 18000,
      status: "open",
    },
  ];
  const appointments: Appointment[] = [
    {
      id: "meet-1",
      calendarId: roster[1].calendarId,
      title: "Discovery · Harbor Fitness",
      startTime: `${shiftDay(today, 1)}T18:00:00.000Z`,
      appointmentStatus: "confirmed",
      contactId: "c-2",
    },
    {
      id: "meet-2",
      calendarId: roster[0].calendarId,
      title: "Discovery · Northstar Dental",
      startTime: `${shiftDay(today, 2)}T17:00:00.000Z`,
      appointmentStatus: "confirmed",
      contactId: "c-1",
    },
  ];
  const won = [
    {
      id: "won-1",
      owner: USER_IDS.luis,
      value: 120000,
      wonAt: midnight(shiftDay(today, -4)),
      contactId: "c-9",
      contractMonths: 12,
    },
    {
      id: "won-2",
      owner: USER_IDS.jaycob,
      value: 80000,
      wonAt: midnight(shiftDay(today, -8)),
      contactId: "c-8",
      contractMonths: 12,
    },
    {
      id: "won-3",
      owner: USER_IDS.lauren,
      value: 20000,
      wonAt: midnight(shiftDay(today, -2)),
      contactId: "c-7",
      contractMonths: null,
    },
    {
      id: "won-ytd",
      owner: USER_IDS.luis,
      value: 360000,
      wonAt: "2026-03-12T18:00:00.000Z",
      contactId: "c-6",
      contractMonths: 12,
    },
    {
      id: "won-jan",
      owner: USER_IDS.jaycob,
      value: 240000,
      wonAt: "2026-01-16T19:00:00.000Z",
      contactId: "c-11",
      contractMonths: 12,
    },
    {
      id: "won-feb",
      owner: USER_IDS.lauren,
      value: 180000,
      wonAt: "2026-02-11T19:00:00.000Z",
      contactId: "c-12",
      contractMonths: 12,
    },
    {
      id: "won-apr",
      owner: USER_IDS.luis,
      value: 420000,
      wonAt: "2026-04-08T18:00:00.000Z",
      contactId: "c-13",
      contractMonths: 12,
    },
    {
      id: "won-may",
      owner: USER_IDS.jaycob,
      value: 300000,
      wonAt: "2026-05-19T18:00:00.000Z",
      contactId: "c-14",
      contractMonths: 12,
    },
    {
      id: "won-jun",
      owner: USER_IDS.lauren,
      value: 210000,
      wonAt: "2026-06-10T18:00:00.000Z",
      contactId: "c-15",
      contractMonths: 6,
    },
    {
      id: "won-jul",
      owner: USER_IDS.luis,
      value: 390000,
      wonAt: "2026-07-22T18:00:00.000Z",
      contactId: "c-16",
      contractMonths: 12,
    },
    {
      id: "won-aug",
      owner: USER_IDS.jaycob,
      value: 270000,
      wonAt: "2026-08-14T18:00:00.000Z",
      contactId: "c-17",
      contractMonths: 12,
    },
    {
      id: "won-sep",
      owner: USER_IDS.lauren,
      value: 150000,
      wonAt: "2026-09-09T18:00:00.000Z",
      contactId: "c-18",
      contractMonths: 12,
    },
    {
      id: "won-oct",
      owner: USER_IDS.luis,
      value: 480000,
      wonAt: "2026-10-21T18:00:00.000Z",
      contactId: "c-19",
      contractMonths: 12,
    },
    {
      id: "won-nov",
      owner: USER_IDS.jaycob,
      value: 330000,
      wonAt: "2026-11-18T19:00:00.000Z",
      contactId: "c-20",
      contractMonths: 12,
    },
    {
      id: "won-lucaci",
      owner: USER_IDS.jason,
      value: 2500,
      wonAt: midnight(shiftDay(today, -1)),
      contactId: "c-21",
      contractMonths: 6,
    },
  ];
  return {
    syncedAt: now.toISOString(),
    range,
    rows: roster.map((rep) => ({
      rep,
      current: metricsFor(rep.slug, true),
      previous: metricsFor(rep.slug, false),
    })),
    pipelines: SALES_PIPELINE_IDS.map((id, i) => ({
      id,
      name: `${roster[Math.min(i, roster.length - 1)].name.split(" ")[0]} pipeline`,
      stages: [
        { id: "stage-discovery", name: "Discovery", position: 1 },
        { id: "stage-proposal", name: "Proposal", position: 2 },
      ],
    })),
    deals,
    appointments,
    tasks: [],
    daily: dailyFor(range, roster),
    errors: [],
    available: {
      calls: true,
      opportunities: true,
      appointments: true,
      tasks: false,
    },
    warnings: [
      "Chris: configure a Discovery calendar to include meeting metrics.",
    ],
    contractLengthField: true,
    yearToDate: yearToDate(won, now),
    funnel: roster.map((rep) => demoFunnel(rep)),
    agreementSource: "documents",
  };
}

export function salesDemoTasks(): { tasks: Task[]; syncedAt: string } {
  const roster = reps();
  return {
    syncedAt: new Date().toISOString(),
    tasks: [
      {
        id: "task-1",
        title: "Send proposal recap",
        dueDate: new Date(Date.now() - 86400000).toISOString(),
        assignedTo: roster[0].userId!,
        completed: false,
        contactId: "c-1",
      },
      {
        id: "task-2",
        title: "Confirm Discovery attendance",
        dueDate: new Date(Date.now() + 86400000).toISOString(),
        assignedTo: roster[1].userId!,
        completed: false,
        contactId: "c-2",
      },
    ],
  };
}
