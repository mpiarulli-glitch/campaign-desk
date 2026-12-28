"use client";
import { reviewPreview } from "@/lib/review-preview";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { ReviewQueueItem } from "@/lib/review-queue";
export function ReviewInbox({
  compact = false,
  currentId,
  revision,
  beforeNavigate,
  disabled = false,
}: {
  compact?: boolean;
  currentId?: string;
  revision?: string;
  beforeNavigate?: () => Promise<boolean>;
  disabled?: boolean;
}) {
  const router = useRouter();
  const [items, setItems] = useState<ReviewQueueItem[]>([]);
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
        if (compact) return;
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
  }, [compact]);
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
    if (viewer && !compact) {
      try {
        localStorage.setItem(`cd-review-inbox:${viewer}`, filter);
      } catch {
        /* Optional view preference. */
      }
    }
  }, [viewer, filter, compact]);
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
  const { recent, older } = reviewPreview(items);
  const rowsFor = (key: string) => {
    if (compact && key === "older") return older;
    const pool = compact ? recent : items;
    if (key === "all") return pool;
    return pool.filter((row) =>
      key === "overdue" ? row.overdue : row.category === key,
    );
  };
  const shown = rowsFor(filter);
  return (
    <section
      className={`review-inbox card card-pad${compact ? " inbox-home" : ""}`}
      aria-label="Your review inbox"
    >
      <header>
        <div>
          <h2 className="h2">Review inbox</h2>
          {!compact && (
            <p className="muted">
              Overdue means the Basecamp due date has passed.
            </p>
          )}
        </div>
        <button
          type="button"
          className={compact ? "hub-text" : "btn btn-sm"}
          onClick={() => void load()}
        >
          Refresh
        </button>
      </header>
      <div
        className="review-inbox-filters"
        role="group"
        aria-label="Filter review inbox"
      >
        {[
          ["all", compact ? "Current" : "All"],
          ["review", "Needs review"],
          ["revision", "Revisions"],
          ["overdue", "Past due"],
          ...(compact && (older.length || filter === "older")
            ? [["older", "Older"]]
            : []),
        ].map(([key, label]) => (
          <button
            type="button"
            key={key}
            aria-pressed={filter === key}
            onClick={() => setFilter(key)}
          >
            {label} <strong>{rowsFor(key).length}</strong>
          </button>
        ))}
      </div>
      {compact && filter === "older" && (
        <p className="muted">No due date · waiting 30 days or more</p>
      )}
      {error && <p role="alert">{error}</p>}
      {!loaded ? (
        <p role="status">Loading your reviews…</p>
      ) : !shown.length ? (
        <p className="muted">No reviews in this view.</p>
      ) : (
        <ul>
          {shown.slice(0, compact ? 4 : undefined).map((row) => (
            <li key={row.id}>
              <Link href={row.href}>
                <div>
                  <strong>{row.title}</strong>
                  <span>{row.client}</span>
                </div>
                <div>
                  <span className={row.overdue ? "is-overdue" : ""}>
                    {row.overdue
                      ? row.category === "revision"
                        ? "Revise · past due"
                        : "Review · past due"
                      : row.category === "revision"
                        ? "Revise"
                        : "Review"}
                  </span>
                  <small>
                    {row.dueOn
                      ? `Due ${row.dueOn.slice(0, 10)}`
                      : row.waitingDays === 0
                        ? "Today"
                        : row.waitingDays === 1
                          ? "1 day waiting"
                          : `${row.waitingDays} days waiting`}
                  </small>
                </div>
                <span aria-hidden="true">→</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {compact && (
        <Link href="/admin/reviews">View all reviews ({items.length}) →</Link>
      )}
    </section>
  );
}
