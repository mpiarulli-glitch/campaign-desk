"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { ReviewQueueItem } from "@/lib/review-queue";
export function ReviewInbox({
  currentId,
  revision,
  beforeNavigate,
  disabled = false,
}: {
  currentId?: string;
  revision?: string;
  beforeNavigate?: () => Promise<boolean>;
  disabled?: boolean;
}) {
  const router = useRouter();
  const [team, setTeam] = useState(false);
  const [queue, setItems] = useState<ReviewQueueItem[]>([]);
  const [loaded, setLoaded] = useState(false),
    [allowed, setAllowed] = useState(true),
    [error, setError] = useState("");
  const [filter, setFilter] = useState("all"),
    [busy, setBusy] = useState(false);
  const [viewer, setViewer] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/reviews/queue", { cache: "no-store" });
      if (response.status === 403) {
        setAllowed(false);
        return;
      }
      if (!response.ok) throw new Error("Review inbox couldn't refresh.");
      const data = await response.json();
      setItems(data.items || []);
      setError("");
      if (typeof data.viewer === "string") {
        setViewer(data.viewer);
        try {
          const saved = localStorage.getItem(`cd-review-inbox:${data.viewer}`);
          if (["all", "review", "revision", "overdue"].includes(saved || ""))
            setFilter(saved!);
        } catch {
          /* Optional view preference. */
        }
      }
    } catch {
      setError("Review inbox couldn't refresh. Try again.");
    } finally {
      setLoaded(true);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load, revision]);
  useEffect(() => {
    const refresh = () => {
      void load();
    };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [load]);
  useEffect(() => {
    if (viewer) {
      try {
        localStorage.setItem(`cd-review-inbox:${viewer}`, filter);
      } catch {
        /* Optional view preference. */
      }
    }
  }, [viewer, filter]);
  if (!allowed) return null;
  const navigate = async (href: string) => {
    if (busy || disabled) return;
    setBusy(true);
    if (beforeNavigate && !(await beforeNavigate())) {
      setError(
        "Your draft could not be saved. Keep this review open and try again.",
      );
      setBusy(false);
      return;
    }
    router.push(href);
    setBusy(false);
  };
  const mine = queue.filter(
    (row) => row.assignedToMe && row.category === "review",
  );
  const items = team ? queue : mine;
  if (currentId) {
    const reviews = items.filter((row) => row.category === "review");
    const current = reviews.findIndex((row) => row.id === currentId);
    const next =
      reviews.slice(current + 1).find((row) => row.id !== currentId) ||
      reviews.find((row) => row.id !== currentId);
    return (
      <div className="review-next" aria-label="Review queue navigation">
        <Link
          href="/admin/reviews"
          onClick={(event) => {
            event.preventDefault();
            void navigate("/admin/reviews");
          }}
        >
          Review inbox{loaded ? ` · ${items.length}` : ""}
        </Link>
        {next ? (
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy || disabled}
            onClick={() => void navigate(next.href)}
          >
            Next review → <span>{next.client}</span>
          </button>
        ) : loaded && !error ? (
          <span>No other reviews waiting</span>
        ) : null}
        {error && <span role="status">{error}</span>}
      </div>
    );
  }
  const shown = !team
    ? mine
    : items.filter(
        (row) =>
          filter === "all" ||
          (filter === "overdue" ? row.overdue : row.category === filter),
      );
  return (
    <section
      className="review-inbox card card-pad"
      aria-label="Your review inbox"
    >
      <header>
        <div
          className="review-inbox-filters"
          role="group"
          aria-label="Review scope"
        >
          <button aria-pressed={!team} onClick={() => setTeam(false)}>
            Assigned to me {loaded && mine.length}
          </button>
          <button aria-pressed={team} onClick={() => setTeam(true)}>
            Team
          </button>
        </div>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => void load()}
        >
          Refresh
        </button>
      </header>
      {team && (
        <div
          className="review-inbox-filters"
          role="group"
          aria-label="Filter review inbox"
        >
          {[
            ["all", "All"],
            ["review", "Needs review"],
            ["revision", "Revisions"],
            ["overdue", "Overdue"],
          ].map(([key, label]) => (
            <button
              type="button"
              key={key}
              aria-pressed={filter === key}
              onClick={() => setFilter(key)}
            >
              {label}{" "}
              <strong>
                {
                  items.filter(
                    (row) =>
                      key === "all" ||
                      (key === "overdue" ? row.overdue : row.category === key),
                  ).length
                }
              </strong>
            </button>
          ))}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {!loaded ? (
        <p role="status">Loading your reviews…</p>
      ) : !shown.length ? (
        <p className="muted">
          {team ? "No reviews in this view." : "No reviews assigned to you."}
        </p>
      ) : (
        <ul>
          {shown.map((row) => (
            <li key={row.id}>
              <Link href={row.href}>
                <div>
                  <strong>{row.title}</strong>
                  <span>{row.client}</span>
                </div>
                <div>
                  <span className={row.overdue ? "is-overdue" : ""}>
                    {row.overdue
                      ? "Overdue"
                      : row.category === "revision"
                        ? "Revisions needed"
                        : "Ready for review"}
                  </span>
                  <small>
                    {row.dueOn
                      ? `Due ${row.dueOn.slice(0, 10)}`
                      : `${row.waitingDays} days waiting`}
                  </small>
                </div>
                <span aria-hidden="true">→</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
