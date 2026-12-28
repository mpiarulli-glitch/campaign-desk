"use client";
import Link from "next/link";
import { useState, useRef } from "react";
import {
  blank,
  bodyTiming,
  defaultWpm,
  readSpeeds,
  examples,
  fields,
  script,
  angles,
  suggestedMix,
  parts,
  partKey,
  type Review,
  type Saved,
  type Offer,
} from "@/lib/video-script";
import { save, remove, feedback } from "@/app/admin/production/scripts/actions";
import Reader from "./Reader";
import s from "./studio.module.css";
export default function Studio({
  initial,
  notes,
}: {
  initial: Saved[];
  notes: Review[];
}) {
  const [list, setList] = useState(initial),
    [selected, setSelected] = useState(initial[0]?.id || 0),
    [offer, setOffer] = useState(initial[0]?.offer || examples[0]),
    [original, setOriginal] = useState(offer),
    [query, setQuery] = useState(""),
    [msg, setMsg] = useState(""),
    [busy, setBusy] = useState(false),
    [view, setView] = useState(false);
  const active = list.find((x) => x.id === selected);
  const dirty = JSON.stringify(original) !== JSON.stringify(offer);
  const ready = active && !dirty;
  const form = useRef<HTMLFormElement>(null);
  const preview = useRef<HTMLElement>(null);
  const [index, pick] = useState(0);
  const library = useRef<HTMLDialogElement>(null);
  const sheet = script(offer);
  const [hook, body, cta] = suggestedMix(index).map(
    (n, i) => sheet.groups[i][n],
  );
  const wpm = offer.wpm ?? defaultWpm;
  const pace = bodyTiming(body.line, wpm);
  const link = active ? "/shoot/" + active.token + "?angle=" + (index + 1) : "";
  const matches = list.filter(({ offer: o }) =>
    (o.client + " " + o.item)
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  );
  function choose(n: number) {
    if (n !== index) setDraft("");
    pick((n + angles.length) % angles.length);
    setMsg("");
  }
  function change(k: keyof Offer, value: string) {
    if (
      k === "kind" &&
      value !== offer.kind &&
      Object.keys(offer.edits || {}).length
    ) {
      if (!confirm("Switch types and reset custom wording?")) return;
      setOffer({ ...offer, kind: value as Offer["kind"], edits: {} });
      setMsg("");
      return;
    }
    setOffer({ ...offer, [k]: value });
    setMsg("");
  }
  const input = (k: keyof typeof fields) => (
    <label key={k}>
      {k === "item" ? offer.kind : fields[k]}
      {k === "client" ? " *" : ""}
      <input
        required={k === "client"}
        maxLength={180}
        value={offer[k]}
        placeholder={"e.g. " + examples[offer.kind === "Product" ? 1 : 0][k]}
        onChange={(e) => change(k, e.target.value)}
      />
    </label>
  );
  async function copy() {
    try {
      await navigator.clipboard.writeText(location.origin + link);
      setMsg("Client link copied");
    } catch {
      setMsg("Open the client view and copy the address.");
    }
  }
  const [comments, setComments] = useState(notes),
    [draft, setDraft] = useState(""),
    [part, setPart] = useState(0),
    [reviewMsg, report] = useState(""),
    [sending, send] = useState(false);
  const review = useRef<HTMLDialogElement>(null),
    edit = useRef<HTMLDialogElement>(null);
  const count = (id: number) =>
    comments.filter((c) => c.offer_id === id && !c.resolved).length;
  async function update(action: Parameters<typeof feedback>[0]) {
    send(true);
    report("");
    try {
      setComments(await feedback(action));
      if (action && "offer" in action) setDraft("");
    } catch {
      report("Couldn’t update feedback. Reload to check for changes.");
    } finally {
      send(false);
    }
  }
  const generated = script({ ...offer, edits: undefined });
  const [h, b, c] = suggestedMix(index).map((n, i) => generated.groups[i][n]);
  const defaults = [h.camera, h.line, h.text, b.line, c.line];
  function open(next: Offer, id = 0) {
    if (dirty && !confirm("Discard unsaved edits?")) return;
    setDraft("");
    setPart(0);
    library.current?.close();
    setQuery("");
    pick(0);
    setOffer(next);
    setOriginal(next);
    setSelected(id);
    setMsg("");
    setView(false);
    if (next === blank)
      requestAnimationFrame(() =>
        form.current?.querySelector("input")?.focus(),
      );
  }
  async function commit(deleting = false) {
    if (deleting && !confirm("Delete this offer and disable its client link?"))
      return;
    if (
      !deleting &&
      active &&
      offer.kind !== active.offer.kind &&
      !confirm("Changing offer type resets the proof checklist. Continue?")
    )
      return;
    setBusy(true);
    try {
      const v = active?.version || 0;
      if (deleting) {
        if (!(await remove(selected, v))) throw Error();
        setList(list.filter((x) => x.id !== selected));
        setSelected(0);
        setOffer(blank);
        setOriginal(blank);
        setDraft("");
        pick(0);
        setMsg("Deleted");
      } else {
        const saved = await save(offer, selected, v);
        if (!saved) throw Error();
        setList([saved, ...list.filter((x) => x.id !== selected)]);
        setSelected(saved.id);
        setOffer(saved.offer);
        setOriginal(saved.offer);
        setQuery("");
        setMsg("Saved");
      }
    } catch {
      setMsg(
        "Couldn’t update. Copy your edits and reload to check for changes.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className={s.studio}>
      <Link className={s.back} href="/admin/video">
        ← Video Production Hub
      </Link>
      <header className={s.bar}>
        <h1>Script Creator</h1>
        <button disabled={busy} onClick={() => library.current?.showModal()}>
          Offer library · {list.length}
        </button>
        <button
          disabled={busy}
          className={s.yellow}
          onClick={() => open(blank)}
        >
          ＋ New client offer
        </button>
      </header>
      <div className={s.tools}>
        <div className={s.segment}>
          {["Create", "Shoot sheet"].map((t, i) => (
            <button
              key={t}
              aria-pressed={view === !!i}
              onClick={() => setView(!!i)}
            >
              {t}
            </button>
          ))}
        </div>
        <span role="status">
          {msg ||
            (ready
              ? "✓ Saved"
              : dirty
                ? "Unsaved changes"
                : examples.includes(offer)
                  ? "Example offer"
                  : "New offer")}
        </span>
        {active && (
          <button
            onClick={() => {
              review.current?.showModal();
              void update(null);
            }}
          >
            Feedback · {count(selected)}
          </button>
        )}
        {ready ? (
          <>
            <a href={link} target="_blank" rel="noreferrer">
              Client view ↗
            </a>
            <button className={s.yellow} onClick={copy}>
              Copy client link
            </button>
          </>
        ) : (
          <button
            className={s.yellow}
            disabled={busy || !offer.client.trim()}
            onClick={() => commit()}
          >
            {busy ? "Saving…" : "Save offer"}
          </button>
        )}
      </div>
      {view ? (
        <Reader
          key={selected}
          initialHook={index}
          onHook={choose}
          sheet={sheet}
          token={ready ? active.token : ""}
          mask={ready ? active.mask : 0}
          version={active?.version || 0}
          onMask={(mask) =>
            setList((prev) =>
              prev.map((x) => (x.id === selected ? { ...x, mask } : x)),
            )
          }
        />
      ) : (
        <div className={s.columns}>
          <form
            ref={form}
            className={s.paper}
            onSubmit={(e) => {
              e.preventDefault();
              if (!ready && offer.client.trim()) void commit();
            }}
          >
            <fieldset disabled={busy}>
              <div className={s.bar}>
                <h2>Offer</h2>
                <div className={s.segment}>
                  {["Service", "Product"].map((k) => (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={k === offer.kind}
                      onClick={() => change("kind", k)}
                    >
                      {k}
                    </button>
                  ))}
                </div>
              </div>
              <div className={s.pair}>
                {input("client")}
                {input("brand")}
              </div>
              {input("item")}
              <div className={s.pair}>
                {input("deal")}
                {input("time")}
              </div>
              <h3>Audience & outcome</h3>
              {input("audience")}
              <div className={s.pair}>
                {input("pain")}
                {input("dream")}
              </div>
              <h3>Reasons to act</h3>
              <div className={s.pair}>
                {input("bonus")}
                {input("guarantee")}
              </div>
              {input("action")}
              <details>
                <summary>
                  Internal notes {offer.notes.trim() ? "· Added" : ""}
                </summary>
                <textarea
                  aria-label="Internal notes"
                  placeholder="Only your team can see these notes"
                  maxLength={4000}
                  rows={3}
                  value={offer.notes}
                  onChange={(e) => change("notes", e.target.value)}
                />
              </details>
              <div className={s.bar}>
                {!ready && (
                  <button className={s.yellow} disabled={!offer.client.trim()}>
                    Save offer
                  </button>
                )}
                {active && (
                  <>
                    <button
                      type="button"
                      disabled={dirty}
                      onClick={() =>
                        open({
                          ...offer,
                          client: offer.client.slice(0, 173) + " (copy)",
                        })
                      }
                    >
                      Duplicate
                    </button>
                    <button
                      className={s.delete}
                      type="button"
                      onClick={() => commit(true)}
                    >
                      Delete
                    </button>
                  </>
                )}
              </div>
              <button
                type="button"
                className={s.jump}
                onClick={() => preview.current?.scrollIntoView()}
              >
                Preview script ↑
              </button>
            </fieldset>
          </form>
          <section
            ref={preview}
            className={s.preview}
            aria-label="Live script preview"
          >
            <div className={s.bar}>
              <h2>Creative angle</h2>
              <button
                className={s.jump}
                onClick={() => form.current?.scrollIntoView()}
              >
                Edit offer ↓
              </button>
              <span>{index + 1} of 10</span>
            </div>
            <p>Try another way to sell the same offer.</p>
            <div className={s.controls}>
              <button
                aria-label="Previous angle"
                onClick={() => choose(index - 1)}
              >
                ‹
              </button>
              <select
                aria-label="Creative angle"
                value={index}
                onChange={(e) => choose(Number(e.target.value))}
              >
                {angles.map(([name], i) => (
                  <option key={name} value={i}>
                    {name}
                  </option>
                ))}
              </select>
              <button aria-label="Next angle" onClick={() => choose(index + 1)}>
                ›
              </button>
            </div>
            <div aria-live="polite">
              <article className={s.frame}>
                <div className={s.bar}>
                  <b>Visual hook</b>
                  <time>0–2 sec</time>
                </div>
                <h3>{hook.camera}</h3>
                <div className={s.shot}>
                  <svg
                    width="17"
                    height="17"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    fill="none"
                    strokeWidth="1.8"
                    aria-hidden="true"
                  >
                    <rect x="2" y="6" width="14" height="12" rx="3" />
                    <path d="m16 10 6-3v10l-6-3z" />
                  </svg>
                  {hook.framing}
                </div>
              </article>
              <div className={s.voice}>
                <b>Spoken hook</b>
                <h3>“{hook.line}”</h3>
                <span>On screen</span> <strong>{hook.text}</strong>
              </div>
              <details open>
                <summary>
                  {body.label} · {pace.label}
                  {pace.advice}
                </summary>
                <div className={s.bar}>
                  <span>15–20 sec · {pace.words} words</span>
                  <label>
                    Read pace{" "}
                    <select
                      disabled={busy}
                      value={wpm}
                      onChange={(e) => {
                        setOffer({ ...offer, wpm: Number(e.target.value) });
                        setMsg("");
                      }}
                    >
                      {readSpeeds.map((n) => (
                        <option key={n} value={n}>
                          {n} wpm
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <p>{body.line}</p>
                <span>CTA · separate take</span>
                <br />
                <strong>{cta.line}</strong>
              </details>
            </div>
            <div className={s.bar}>
              <button disabled={busy} onClick={() => edit.current?.showModal()}>
                Edit script
              </button>
              <button
                className={s.full}
                onClick={() => {
                  setView(true);
                  window.scrollTo(0, 0);
                }}
              >
                Open shoot sheet →
              </button>
            </div>
            <p>Client links open on this angle. Clients can browse all 10.</p>
          </section>
        </div>
      )}
      <dialog className={s.library} ref={edit}>
        <div className={s.bar}>
          <h2>Edit · {hook.angle}</h2>
          <button onClick={() => edit.current?.close()}>Done</button>
        </div>
        <p>
          Custom wording stays in place when the offer changes. Clear a field to
          restore its suggestion. Body and CTA edits apply to every mix using
          that take.
        </p>
        {parts.map((label, i) => {
          const key = partKey(index, i);
          return (
            <label key={key}>
              {i === 3 ? body.label : i === 4 ? cta.label : label}
              {i === 3 && (
                <span aria-live="polite">
                  {pace.words} words · {pace.label} at {wpm} wpm · Target 15–20
                  sec{pace.advice}
                </span>
              )}
              <textarea
                rows={i === 3 ? 4 : 2}
                maxLength={900}
                value={offer.edits?.[key] ?? defaults[i]}
                placeholder={defaults[i]}
                onChange={(e) => {
                  setOffer({
                    ...offer,
                    edits: { ...offer.edits, [key]: e.target.value },
                  });
                  setMsg("");
                }}
              />
            </label>
          );
        })}
      </dialog>
      <dialog ref={review} className={s.library}>
        <div className={s.bar}>
          <h2>Team feedback</h2>
          <button
            aria-label="Close feedback"
            onClick={() => review.current?.close()}
          >
            ×
          </button>
        </div>
        <p>
          Internal only · {active?.offer.client} · {hook.angle}
        </p>
        <label>
          Comment on
          <select value={part} onChange={(e) => setPart(+e.target.value)}>
            {parts.map((t, i) => (
              <option key={t} value={i}>
                {i === 3 ? body.label : i === 4 ? cta.label : t}
              </option>
            ))}
          </select>
        </label>
        <p>{[hook.camera, hook.line, hook.text, body.line, cta.line][part]}</p>
        <textarea
          aria-label="Team feedback"
          placeholder="What should the team change?"
          value={draft}
          maxLength={2000}
          rows={3}
          disabled={sending}
          onChange={(e) => setDraft(e.target.value)}
        />
        <button
          className={s.yellow}
          disabled={!ready || !draft.trim() || sending}
          onClick={() =>
            active &&
            update({
              offer: selected,
              version: active.version,
              angle: index,
              part,
              message: draft,
            })
          }
        >
          {ready ? "Post feedback" : "Save the offer first"}
        </button>
        <div role="status">{reviewMsg}</div>
        {comments
          .filter((n) => n.offer_id === selected)
          .map((n) => (
            <article key={n.id}>
              <strong>{n.author}</strong> · {angles[n.angle][0]} ·{" "}
              {parts[n.part]} · v{n.version}
              <p>{n.message}</p>
              <div className={s.bar}>
                <button
                  disabled={busy}
                  onClick={() => {
                    choose(n.angle);
                    setView(false);
                    review.current?.close();
                    edit.current?.showModal();
                  }}
                >
                  Edit script
                </button>
                <button
                  disabled={sending || !ready}
                  onClick={() => update({ id: n.id, done: !n.resolved })}
                >
                  {n.resolved ? "Resolved · Reopen" : "Resolve"}
                </button>
              </div>
            </article>
          ))}
      </dialog>
      <dialog ref={library} className={s.library}>
        <div className={s.bar}>
          <h2>Offer library</h2>
          <button
            aria-label="Close library"
            onClick={() => library.current?.close()}
          >
            ×
          </button>
        </div>
        <input
          type="search"
          aria-label="Search offers"
          placeholder="Find a client or offer"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {matches.map((x) => (
          <button
            key={x.id}
            aria-pressed={selected === x.id}
            onClick={() => open(x.offer, x.id)}
          >
            {x.offer.client}
            {count(x.id) > 0 && " · " + count(x.id) + " open notes"}
            <span>
              {x.offer.item} · {x.offer.deal}
            </span>
          </button>
        ))}
        {!matches.length && (
          <p>
            {query
              ? "No matching offers."
              : "Your saved offers will appear here."}
          </p>
        )}
        <h3>Starter examples</h3>
        {examples.map((x) => (
          <button key={x.kind} onClick={() => open(x)}>
            {x.item}
            <span>
              {x.kind} · {x.deal}
            </span>
          </button>
        ))}
      </dialog>
    </main>
  );
}
