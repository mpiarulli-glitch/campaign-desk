import { NextResponse } from "next/server";
import { isForecastAuthenticated, sessionUserSlug } from "@/lib/auth";
import { isValidPerson } from "@/lib/people";
import { canPlanEmail } from "@/lib/forecast-planner";
import { emailWork, savePlan } from "@/lib/forecast-work";
import { parseWeekStart } from "@/lib/week";
import { forecastSyncItemsForPerson } from "@/lib/forecast-sync";
import { listTasksForPersonWeek } from "@/lib/forecast";

type Params = { params: Promise<{ person: string }> };
const denied = () =>
  NextResponse.json({ error: "Access denied." }, { status: 403 });

export async function GET(request: Request, { params }: Params) {
  const { person } = await params;
  if (!isValidPerson(person) || !(await isForecastAuthenticated(person)))
    return denied();
  const url = new URL(request.url);
  const date = url.searchParams.get("tomorrow");
  if (date) {
    const week = parseWeekStart(date);
    if (!week)
      return NextResponse.json({ error: "Invalid date." }, { status: 400 });
    const list = listTasksForPersonWeek(person, week).filter(
      (t) => t.task_date === date && !t.completed,
    );
    return NextResponse.json({
      tasks: [...list.map((t) => ({
        id: t.id,
        notes: t.notes,
        hours: t.hours,
        client: t.client,
      })),...forecastSyncItemsForPerson(person,week).filter(i=>i.date===date&&i.source==="estimate").map(i=>({id:"sync-"+i.id,client:i.clientName,notes:i.title,hours:i.hours}))],
    });
  }
  const self = await sessionUserSlug();
  if (!canPlanEmail(self, person)) return denied();
  const period = url.searchParams.get("period") || "";
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period))
    return NextResponse.json({ error: "Invalid month." }, { status: 400 });
  return NextResponse.json({ items: emailWork(self, person, period) });
}

export async function POST(request: Request, { params }: Params) {
  const { person } = await params;
  if (!isValidPerson(person) || !(await isForecastAuthenticated(person)))
    return denied();
  const self = await sessionUserSlug();
  const input = await request.json().catch(() => null);
  if (!input || typeof input !== "object")
    return NextResponse.json({ error: "Invalid task." }, { status: 400 });
  if (input.hubKey && !canPlanEmail(self, person)) return denied();
  try {
    const ids = savePlan(person, self, input);
    return NextResponse.json({ ids });
  } catch (error) {
    const message =
      error instanceof Error && error.name === "Error"
        ? error.message
        : "Could not save this task.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
