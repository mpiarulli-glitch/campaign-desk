"use client";
import Link from "next/link";
import { useRef, useState } from "react";
import {
  createPack,
  mutatePack,
} from "@/app/admin/video/scripts/library-actions";
import {
  ordered,
  parseAds,
  spoken,
  sampleAds,
  kinds,
  type Booking,
  type Reel,
  type Clip,
  type Change,
} from "@/lib/film";
import { Prompter } from "./Takes";
import s from "./library.module.css";

const instructions = `Format the finished scripts for the Script Library. Return plain text only. Start each ad with Ad 1: Unique title, then Ad 2: Another title, and so on. Give each clip its own line. Repeat labels as needed. Use only these labels:
Visual hook: What to show
Hook: Opening words
Body: Main spoken words
CTA: Closing words
B-roll: Extra shot
Overlay: Words on screen
Only put words the client says in Hook, Body and CTA. Keep shared clips identical across ads. Leave out unused labels. If operating the Hub, choose the specified client and shoot, paste all ads together, check the preview and save once.`;

function titles(clips: Clip[]) {
  return [...new Set(clips.flatMap((c) => c.ads))];
}
function openNotes(c: Clip) {
  return c.notes.filter((n) => !n.done).length;
}
function count(clips: Clip[]) {
  return clips.filter((c) => c.state === "Got it").length;
}
export default function ScriptLibrary({
  initial,
  clients,
  bookings,
  shoot,
}: {
  initial: Reel[];
  clients: { id: string; name: string }[];
  bookings: Booking[];
  shoot: string;
}) {
  const slot = bookings.find((b) => b.id === shoot);
  const [items, setItems] = useState(initial),
    [id, select] = useState(
      (shoot ? initial.find((r) => r.booking === shoot) : initial[0])?.id,
    );
  const active = items.find((x) => x.id === id);
  const [client, setClient] = useState(slot?.client_id || ""),
    [booking, setBooking] = useState(slot?.id || ""),
    [title, setTitle] = useState(""),
    [raw, paste] = useState(""),
    [preview, show] = useState<Clip[]>([]);
  const [query, search] = useState(""),
    [ad, filter] = useState(""),
    [mode, sort] = useState("All"),
    [busy, wait] = useState(false),
    [error, warn] = useState(""),
    [message, notify] = useState("");
  const modal = useRef<HTMLDialogElement>(null),
    editor = useRef<HTMLDialogElement>(null);
  const [index, pick] = useState(0),
    [editing, edit] = useState(false),
    [value, write] = useState("");
  const filming = useRef<HTMLDialogElement>(null);
  const [copyHelp, setCopyHelp] = useState("");
  const remaining = (active?.clips || [])
    .filter((c) => c.state !== "Got it" && c.kind !== "Overlay")
    .sort((a, b) => kinds.indexOf(a.kind) - kinds.indexOf(b.kind));
  const next = remaining[0];
  const clip = active?.clips[index];
  const list = items.filter((r) =>
    (r.client + " " + r.shoot + " " + titles(r.clips).join(" "))
      .toLowerCase()
      .includes(query.toLowerCase()),
  );
  function open(id: number) {
    select(id);
    filter("");
    sort("All");
    notify("");
    warn("");
    pick(0);
  }
  function add() {
    warn("");
    setCopyHelp("");
    show([]);
    modal.current?.showModal();
  }
  function split() {
    try {
      warn("");
      show(parseAds(raw));
      modal.current?.scrollTo(0, 0);
    } catch (e) {
      warn((e as Error).message);
    }
  }
  async function save() {
    if (busy) return;
    wait(true);
    warn("");
    try {
      const r = await createPack(client, booking, title, raw);
      setItems([r, ...items]);
      open(r.id);
      search("");
      paste("");
      setTitle("");
      modal.current?.close();
    } catch {
      warn(
        "Couldn’t save. Check the client, shoot and labels, then try again.",
      );
    } finally {
      wait(false);
    }
  }
  async function change(action: Change) {
    if (!active || busy) return;
    wait(true);
    warn("");
    notify("");
    try {
      const r = await mutatePack(active.id, active.version, action);
      if (!r) {
        warn("The team updated this shoot. Copy any unsaved text and reload.");
        return;
      }
      setItems(items.map((x) => (x.id === r.id ? r : x)));
      if (action.type === "edit" || action.type === "note") {
        write("");
        editor.current?.close();
      }
      if (action.type === "share")
        notify("Client view enabled. Copy the link when ready.");
    } catch {
      warn("Couldn’t save this change. Please try again.");
    } finally {
      wait(false);
    }
  }
  function discuss(i: number, isEdit: boolean) {
    if (!active) return;
    pick(i);
    edit(isEdit);
    write(isEdit ? active.clips[i].text : "");
    warn("");
    editor.current?.showModal();
  }
  const visible = ordered(active?.clips || [], ad).filter(
    (c) =>
      (!ad || c.ads.includes(ad)) &&
      (mode === "All" ||
        (mode === "To film" && c.state !== "Got it") ||
        (mode === "Feedback" && openNotes(c) > 0) ||
        mode === c.kind),
  );
  const lines = visible.filter((c) => spoken(c.kind));
  const url = active?.token ? "/shoot/" + active.token : "";
  return (
    <main className={s.library}>
      <Link href="/admin/video">← Video Production Hub</Link>
      <header>
        <h1>Script Library</h1>

        <button className={s.primary} disabled={busy} onClick={add}>
          ＋ Add scripts
        </button>
      </header>
      <div className={s.grid}>
        <aside>
          <input
            type="search"
            aria-label="Search scripts"
            placeholder="Client, shoot or ad"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          {list.map((r) => (
            <button
              key={r.id}
              aria-pressed={r.id === id}
              disabled={busy}
              onClick={() => open(r.id)}
            >
              {r.client}
              <span>{r.shoot}</span>
              <span>
                {titles(r.clips).length} ads · {count(r.clips)}/{r.clips.length}{" "}
                captured {r.clips.some(openNotes) ? "· Feedback" : ""}
              </span>
            </button>
          ))}
          {!list.length && (
            <p>
              {items.length
                ? "No matching shoots."
                : "Your saved shoots will appear here."}
            </p>
          )}
          <Link href="/admin/video/scripts/previous">Older scripts</Link>
        </aside>
        {!active ? (
          <section className={s.empty}>
            <small>PRODUCTION WORKSPACE</small>
            <h2>
              {slot
                ? clients.find((c) => c.id === slot.client_id)?.name
                : "Bring your scripts to set"}
            </h2>
            <p>
              {slot ? slot.send_date + " · " : ""}Paste finished ads, review
              each take and film shared lines once.
            </p>
            <button className={s.primary} onClick={add}>
              Add scripts
            </button>{" "}
            <button
              onClick={() => {
                if (!raw) paste(sampleAds);
                add();
              }}
            >
              Try example
            </button>
          </section>
        ) : (
          <section>
            <div className={s.row}>
              <div>
                <small>{active.shoot}</small>
                <h2>{active.client}</h2>
              </div>
              <span>
                {
                  active.clips.filter(
                    (c) => c.kind !== "Overlay" && c.state === "Got it",
                  ).length
                }{" "}
                filmed
              </span>
            </div>
            <progress
              aria-label="Filming progress"
              max={active.clips.filter((c) => c.kind !== "Overlay").length}
              value={
                active.clips.filter((c) => c.kind !== "Overlay").length -
                remaining.length
              }
            />
            <div className={s.row}>
              {next ? (
                <button
                  className={s.primary}
                  onClick={() => {
                    warn("");
                    filming.current?.showModal();
                  }}
                >
                  {remaining.length ===
                  active.clips.filter((c) => c.kind !== "Overlay").length
                    ? "Start filming"
                    : "Keep filming"}
                </button>
              ) : (
                <strong>Filming complete ✓</strong>
              )}
              <span>{remaining.length} clips left to film across all ads</span>
            </div>
            <dialog
              ref={filming}
              onCancel={(e) => {
                if (busy) e.preventDefault();
              }}
            >
              <header>
                <h2>{active.client}</h2>
                <button
                  disabled={busy}
                  onClick={() => filming.current?.close()}
                >
                  Exit
                </button>
              </header>
              {next ? (
                <div key={active.clips.indexOf(next)} aria-live="polite">
                  <small>
                    {next.kind} · {remaining.length} left{" "}
                    {next.state === "Retake" && "· Retake"}
                  </small>
                  <p>{next.ads.join(" / ")}</p>
                  <strong>
                    {spoken(next.kind) ? "Say this" : "Film this"}
                  </strong>
                  <div className={s.line}>{next.text}</div>
                  {openNotes(next) > 0 && (
                    <p>
                      Team feedback ·{" "}
                      {next.notes
                        .filter((n) => !n.done)
                        .map((n) => n.message)
                        .join(" · ")}
                    </p>
                  )}
                  <footer className={s.row}>
                    {spoken(next.kind) && (
                      <Prompter takes={[next]} label="Read full screen" />
                    )}
                    <button
                      className={s.primary}
                      disabled={busy}
                      onClick={() =>
                        change({
                          type: "state",
                          index: active.clips.indexOf(next),
                          value: "Got it",
                        })
                      }
                    >
                      {busy
                        ? "Saving…"
                        : remaining.length === 1
                          ? "Filmed ✓ Finish"
                          : "Filmed ✓ Next clip"}
                    </button>
                  </footer>
                </div>
              ) : (
                <p>All clips filmed! You can close this window.</p>
              )}
              {error && <p role="alert">{error}</p>}
            </dialog>
            <details>
              <summary>Client teleprompter and sharing</summary>
              <div className={s.row}>
                {url ? (
                  <>
                    <Link href={url} target="_blank">
                      Client view ↗
                    </Link>
                    <button
                      disabled={busy}
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(
                            location.origin + url,
                          );
                          notify("Client link copied");
                        } catch {
                          notify("Open Client view and copy its address.");
                        }
                      }}
                    >
                      Copy client link
                    </button>
                    <button
                      disabled={busy}
                      onClick={() =>
                        confirm("Disable this client link?") &&
                        change({ type: "revoke" })
                      }
                    >
                      Disable link
                    </button>
                  </>
                ) : (
                  <button
                    disabled={busy}
                    onClick={() => change({ type: "share" })}
                  >
                    Enable client link
                  </button>
                )}
                <span>All spoken takes only · updates on save</span>
              </div>
            </details>
            <h3>Review clips</h3>
            <div className={s.row}>
              <select
                aria-label="Filter by ad"
                value={ad}
                onChange={(e) => filter(e.target.value)}
              >
                <option value="">
                  All ads ({titles(active.clips).length})
                </option>
                {titles(active.clips).map((t) => (
                  <option key={t}>{t}</option>
                ))}
              </select>
              <select
                aria-label="Filter takes"
                value={mode}
                onChange={(e) => sort(e.target.value)}
              >
                {["All", "To film", "Feedback", ...kinds].map((t) => (
                  <option key={t} value={t}>
                    {t === "All" ? "All takes" : t}
                  </option>
                ))}
              </select>
              <Prompter takes={lines} />
            </div>
            <p role="status">{error || message}</p>
            {!visible.length && <p>No takes match this filter.</p>}
            {visible.map((c) => {
              const i = active.clips.indexOf(c);
              return (
                <article key={i}>
                  <div className={s.row}>
                    <small>
                      {c.kind} · {i + 1}
                    </small>
                    <span>{c.ads.join(" / ")}</span>
                  </div>
                  <p>{c.text}</p>
                  <div className={s.row}>
                    <button
                      disabled={busy}
                      aria-pressed={c.state === "Got it"}
                      onClick={() =>
                        change({
                          type: "state",
                          index: i,
                          value: c.state === "Got it" ? "To film" : "Got it",
                        })
                      }
                    >
                      {c.state === "Got it" ? "✓ Captured" : "Got it"}
                    </button>
                    <button
                      disabled={busy}
                      aria-pressed={c.state === "Retake"}
                      onClick={() =>
                        change({
                          type: "state",
                          index: i,
                          value: c.state === "Retake" ? "To film" : "Retake",
                        })
                      }
                    >
                      Retake
                    </button>
                    {spoken(c.kind) && (
                      <Prompter
                        takes={lines}
                        start={lines.indexOf(c)}
                        label="Read"
                      />
                    )}
                    <button disabled={busy} onClick={() => discuss(i, true)}>
                      Edit
                    </button>
                    <button disabled={busy} onClick={() => discuss(i, false)}>
                      Feedback · {openNotes(c)}
                    </button>
                  </div>
                </article>
              );
            })}
          </section>
        )}
      </div>
      <dialog
        ref={modal}
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
      >
        <header>
          <h2>{preview.length ? "Check your clips" : "Add scripts"}</h2>
          <button
            aria-label="Close"
            disabled={busy}
            onClick={() => modal.current?.close()}
          >
            ×
          </button>
        </header>
        {!preview.length ? (
          <>
            <label>
              1. Pick a client
              <select
                value={client}
                onChange={(e) => {
                  setClient(e.target.value);
                  setBooking("");
                }}
              >
                <option value="">Select a client</option>
                {clients.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              2. Pick a shoot
              <select
                value={booking}
                disabled={!client}
                onChange={(e) => setBooking(e.target.value)}
              >
                <option value="">New shoot</option>
                {bookings
                  .filter((b) => b.client_id === client)
                  .map((b) => (
                    <option value={b.id} key={b.id}>
                      {b.send_date} · {b.send_time || "Time TBD"}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              Shoot name {booking ? "(optional)" : ""}
              <input
                placeholder="Spring campaign"
                value={title}
                maxLength={120}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <div className={s.row}>
              <strong>3. Paste all your ads at once</strong>
              <button
                onClick={() => {
                  if (!raw || confirm("Replace pasted text with the example?"))
                    paste(sampleAds);
                }}
              >
                Use example
              </button>
            </div>
            <p>
              Each labeled line becomes a clip. We group matching clips so you
              only film them once.
            </p>
            <details>
              <summary>Get instructions for your bot</summary>
              <p style={{ whiteSpace: "pre-line" }}>{instructions}</p>
              <button
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(instructions);
                    setCopyHelp("Copied");
                  } catch {
                    setCopyHelp("Select the text above and copy it.");
                  }
                }}
              >
                Copy instructions
              </button>{" "}
              <span role="status">{copyHelp}</span>
            </details>
            <textarea
              aria-label="Finished scripts"
              rows={10}
              value={raw}
              maxLength={60000}
              placeholder={sampleAds}
              onChange={(e) => paste(e.target.value)}
            />
            <button
              disabled={!client || (!booking && !title.trim()) || !raw.trim()}
              className={s.primary}
              onClick={split}
            >
              Check clips →
            </button>
          </>
        ) : (
          <>
            <p>
              {clients.find((c) => c.id === client)?.name} ·{" "}
              {titles(preview).length} ads · {preview.length} clips ·{" "}
              {preview.filter((c) => spoken(c.kind)).length} spoken
            </p>
            <p>
              Identical takes are grouped across ads. Only spoken hooks, bodies
              and CTAs appear in the client view.
            </p>
            {preview.map((c, i) => (
              <article key={i}>
                <small>
                  {c.kind} · {c.ads.join(" / ")}
                </small>
                <p>{c.text}</p>
              </article>
            ))}
            <footer className={s.row}>
              <button disabled={busy} onClick={() => show([])}>
                Go back
              </button>
              <button disabled={busy} className={s.primary} onClick={save}>
                Save scripts
              </button>
            </footer>
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </dialog>
      <dialog
        ref={editor}
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
      >
        <header>
          <h2>{editing ? "Edit take" : "Team feedback"}</h2>
          <button disabled={busy} onClick={() => editor.current?.close()}>
            Close
          </button>
        </header>
        {clip && (
          <>
            <small>
              {clip.kind} · {clip.ads.join(" / ")}
            </small>
            {editing ? (
              <p>
                Applies to every ad listed above. Shared links update on reload.
              </p>
            ) : (
              <>
                <p>{clip.text}</p>
                {clip.notes.map((n, j) => (
                  <article key={j}>
                    <strong>{n.author}</strong>
                    <p>{n.message}</p>
                    <button
                      disabled={busy}
                      onClick={() =>
                        change({ type: "resolve", index, note: j })
                      }
                    >
                      {n.done ? "Resolved · Reopen" : "Resolve"}
                    </button>
                  </article>
                ))}
              </>
            )}
            <textarea
              aria-label={editing ? "Take text" : "Private feedback"}
              placeholder={
                editing ? "" : "Internal only. What needs to change?"
              }
              rows={5}
              value={value}
              maxLength={3500}
              onChange={(e) => write(e.target.value)}
            />
            <button
              className={s.primary}
              disabled={busy || !value.trim()}
              onClick={() =>
                change({ type: editing ? "edit" : "note", index, value })
              }
            >
              {editing ? "Save take" : "Post feedback"}
            </button>
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </dialog>
    </main>
  );
}
