import Link from "next/link";
import { requirePage } from "@/lib/page-gate";
import { teamMonth, shiftMonth } from "@/lib/video-team";
import s from "./hub.module.css";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ month?: string; crew?: string }>;
}) {
  await requirePage("page.production");
  const q = await searchParams;
  const { today, month, shoots, team } = teamMonth(q.month);
  const person = team.find((p) => p.id === q.crew);
  const list = person?.assigned ?? shoots;
  const href = (m: string, id?: string) =>
    "/admin/video?month=" + m + (id ? "&crew=" + encodeURIComponent(id) : "");
  const label = new Date(month + "-01T12:00:00Z").toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
  const booked = list.filter((x) => x.stage === "Booked");
  return (
    <main className={s.hub}>
      <header>
        <div>
          <small>VIDEO DEPARTMENT</small>
          <h1>Video Production Hub</h1>
        </div>
        <nav>
          <Link href="/admin/production">Productions ↗</Link>
          <Link className={s.cta} href="/admin/video/scripts">
            Script Library →
          </Link>
        </nav>
      </header>
      <header>
        <nav>
          <Link
            aria-label="Previous month"
            href={href(shiftMonth(month, -1), person?.id)}
          >
            ‹
          </Link>
          <strong>{label}</strong>
          <Link
            aria-label="Next month"
            href={href(shiftMonth(month, 1), person?.id)}
          >
            ›
          </Link>
          {month !== today.slice(0, 7) && (
            <Link href={href(today.slice(0, 7), person?.id)}>This month</Link>
          )}
        </nav>
        {person ? (
          <Link href={href(month)}>{person.name} · Clear filter ×</Link>
        ) : (
          <span>All videographers</span>
        )}
      </header>
      <div className={s.stats}>
        {[
          ["Total shoots", list.length],
          ["Completed", list.filter((x) => x.stage === "Completed").length],
          ["Booked", booked.length],
          ["Requests", list.filter((x) => x.stage === "Requested").length],
        ].map(([title, n]) => (
          <section key={title}>
            <span>{title}</span>
            <b>{n}</b>
          </section>
        ))}
      </div>
      <section>
        <h2>Videographers</h2>
        <p>
          Choose a row to filter the schedule. Counts use current client
          assignments, including for past months.
        </p>
        <div className={s.scroll}>
          <div className={s.table}>
            <div>
              <span>Team member</span>
              <span>Clients</span>
              <span>Shoots</span>
              <span>Completed</span>
              <span>Next booked this month</span>
            </div>
            {team.map((p) => {
              const next = p.assigned.find((x) => x.stage === "Booked");
              return (
                <Link
                  key={p.id}
                  aria-current={person === p ? "true" : undefined}
                  href={href(month, p === person ? undefined : p.id)}
                >
                  <div>
                    <strong>{p.name}</strong>
                    <span>{p.availability}</span>
                  </div>
                  <strong>{p.accounts.length}</strong>
                  <strong>{p.assigned.length}</strong>
                  <strong>
                    {p.assigned.filter((x) => x.stage === "Completed").length}
                  </strong>
                  <div>
                    {next ? (
                      <>
                        {next.client_name}
                        <span>
                          {next.send_date.slice(5)} ·{" "}
                          {next.send_time || "Time TBD"}
                        </span>
                      </>
                    ) : (
                      "—"
                    )}
                  </div>
                </Link>
              );
            })}
          </div>
        </div>
        {person && (
          <p>
            Active production clients · {person.accounts.join(", ") || "None"}
          </p>
        )}
      </section>
      <section>
        <h2>{person ? person.name + " · " : ""}Shoot schedule</h2>
        {!list.length ? (
          <p>
            No shoots for {label}.{" "}
            <Link href="/admin/production">Open Productions →</Link>
          </p>
        ) : (
          list.map((x) => (
            <div className={s.line} key={x.id}>
              <Link
                className={s.shoot}
                href={"/admin/production/" + encodeURIComponent(x.id)}
              >
                <span>
                  {x.send_date.slice(5)} · {x.send_time || "Time TBD"}
                </span>
                <strong>{x.client_name}</strong>
                <span>{x.name}</span>
                <em>{x.stage} ↗</em>
              </Link>
              <Link
                className={s.scripts}
                href={"/admin/video/scripts?shoot=" + encodeURIComponent(x.id)}
              >
                Scripts →
              </Link>
            </div>
          ))
        )}
        {list.some((x) => x.stage === "Past date") && (
          <p>
            Past date means the date has passed without a completion update.
          </p>
        )}
      </section>
    </main>
  );
}
