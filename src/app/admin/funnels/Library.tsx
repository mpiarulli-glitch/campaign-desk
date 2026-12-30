"use client";
import { useState } from "react";
import {
  catalog,
  blank,
  stages,
  rate,
  valid,
  type Work,
  type Step,
} from "./catalog";
import { save } from "./save";
import s from "./library.module.css";
export default function Library({ initial }: { initial: Work[] }) {
  const [editing, setEditing] = useState(false);
  const [data, set] = useState(initial),
    [saved, remember] = useState(initial),
    [id, select] = useState(0),
    [index, step] = useState(0),
    [q, search] = useState(""),
    [issues, filter] = useState(false),
    [phone, mobile] = useState(false),
    [large, expand] = useState(false),
    [live, embed] = useState(false),
    [adding, add] = useState(false),
    [busy, lock] = useState(false),
    [message, say] = useState(""),
    [dirty, edit] = useState(false);
  const item = catalog[id],
    work = data[id],
    steps: Step[] = [...item.steps, ...work.extra],
    current = steps[index],
    test = work.tests[index] ?? blank();
  const [a, b, c, d] = test.counts,
    A = rate(a, b),
    B = rate(c, d);
  const list = catalog.filter(
    (x) =>
      (!issues || x.warning) &&
      [x.client, x.title, x.steps[0].url]
        .join(" ")
        .toLowerCase()
        .includes(q.trim().toLowerCase()),
  );
  function change(w: Work) {
    set(data.map((v, i) => (i === id ? w : v)));
    say("");
    edit(true);
  }
  function update(p: Partial<typeof test>) {
    change({ ...work, tests: { ...work.tests, [index]: { ...test, ...p } } });
  }
  function go(i: number, j: number) {
    select(i);
    step(j);
    embed(false);
    add(false);
    setEditing(false);
    say("");
  }
  async function persist(w: Work, next = index) {
    if (!valid(w, item.steps.length)) {
      say(
        "Use an HTTPS link and enter visitors ≥ conversions for each version.",
      );
      return;
    }
    say("");
    lock(true);
    try {
      const error = await save(id, w);
      if (error) {
        say(error);
        return;
      }
      change({ ...w, version: w.version + 1 });
      remember(
        saved.map((x, i) => (i === id ? { ...w, version: w.version + 1 } : x)),
      );
      edit(false);
      if (adding) go(id, next);
      say("Saved");
    } catch {
      say("Couldn’t save. Try again.");
    } finally {
      lock(false);
    }
  }
  return (
    <main
      className={s.root}
      onKeyDown={(e) => {
        if (e.key === "Escape") expand(false);
      }}
    >
      <header>
        <h1>Funnels</h1>
        <div className={s.toggle}>
          <button aria-pressed={!issues} onClick={() => filter(false)}>
            All {catalog.length}
          </button>
          <button aria-pressed={issues} onClick={() => filter(true)}>
            Needs attention · {catalog.filter((x) => x.warning).length}
          </button>
        </div>
      </header>
      <div className={s.layout}>
        <aside>
          <input
            type="search"
            placeholder="Find a funnel"
            aria-label="Find a funnel"
            value={q}
            onChange={(e) => search(e.target.value)}
          />
          <div className={s.list}>
            {list.map((x) => (
              <button
                key={x.id}
                disabled={busy || (dirty && id !== x.id)}
                aria-pressed={id === x.id}
                onClick={() => go(x.id, 0)}
              >
                <b>
                  {x.client}
                  {x.warning && <span title={x.warning}> ●</span>}
                </b>
                <small>{x.title}</small>
              </button>
            ))}
            {!list.length && <p>No matches</p>}
          </div>
        </aside>
        <section>
          <header>
            <div>
              <small>{item.client}</small>
              <h2>{item.title}</h2>
            </div>
            <a href={current.url} target="_blank" rel="noreferrer">
              Open page ↗
            </a>
          </header>
          {item.warning && <p className={s.warn}>{item.warning}</p>}
          <nav>
            {steps.map((x, i) => (
              <button
                key={i}
                disabled={busy}
                aria-pressed={index === i}
                onClick={() => go(id, i)}
              >
                {i + 1} · {x.name}
              </button>
            ))}
            {!adding && index >= item.steps.length && (
              <button
                disabled={busy}
                onClick={() => {
                  setEditing(true);
                  add(true);
                }}
              >
                Edit step
              </button>
            )}
            <button
              disabled={busy}
              onClick={() => {
                setEditing(false);
                add(!adding);
              }}
            >
              {adding ? "Cancel" : "+ Add step"}
            </button>
          </nav>
          {adding && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                const extra = [...work.extra];
                const next = editing ? index : steps.length;
                extra[next - item.steps.length] = {
                  name: String(f.get("name")).trim(),
                  url: String(f.get("url")).trim(),
                };
                void persist({ ...work, extra }, next);
              }}
            >
              <input
                name="name"
                defaultValue={editing ? current.name : ""}
                aria-label="Step name"
                placeholder="Step name"
                required
                maxLength={60}
              />
              <input
                name="url"
                defaultValue={editing ? current.url : ""}
                type="url"
                aria-label="Page URL"
                required
                placeholder="https://…"
              />
              <button disabled={busy}>Save step</button>
            </form>
          )}
          {message && <p role="status">{message}</p>}
          <details className={s.card}>
            <summary>
              Conversion test · {test.stage}
              {dirty ? " · Unsaved changes" : ""}
            </summary>
            <fieldset disabled={busy}>
              <header>
                <strong>{current.name}</strong>
                <select
                  aria-label="Test status"
                  value={test.stage}
                  onChange={(e) => update({ stage: e.target.value })}
                >
                  {stages.map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </header>
              {index === 0 && <p>{item.idea}</p>}
              <textarea
                aria-label="Test notes"
                value={test.notes}
                onChange={(e) => update({ notes: e.target.value })}
                maxLength={5000}
                placeholder="What will you change? What counts as a conversion?"
              />
              <details>
                <summary>Compare results · manual entry</summary>
                {["Original", "Variant"].map((label, i) => (
                  <div className={s.metrics} key={label}>
                    {label}
                    {["Visitors", "Conversions"].map((name, j) => (
                      <input
                        key={name}
                        aria-label={label + " " + name}
                        placeholder={name}
                        inputMode="numeric"
                        value={test.counts[i * 2 + j]}
                        onChange={(e) => {
                          const v = e.target.value;
                          if (/^\d{0,10}$/.test(v))
                            update({
                              counts: test.counts.map((x, k) =>
                                k === 2 * i + j ? v : x,
                              ),
                            });
                        }}
                      />
                    ))}
                    {[A, B][i]?.toFixed(2) ?? "—"}%
                  </div>
                ))}
                {A !== null && B !== null && (
                  <b>Change · {(B - A).toFixed(2)} percentage points</b>
                )}
              </details>
              {dirty && (
                <nav>
                  <button className={s.primary} onClick={() => persist(work)}>
                    Save changes
                  </button>
                  <button
                    onClick={() => {
                      set(saved);
                      edit(false);
                      say("");
                    }}
                  >
                    Discard changes
                  </button>
                </nav>
              )}
            </fieldset>
          </details>
          <div className={large ? s.full : s.card}>
            <header>
              <small>
                {live
                  ? "Live · If blocked, open page ↗"
                  : current.shot === undefined
                    ? "External page"
                    : "Snapshot · Dec 30, 2026"}
              </small>
              <nav>
                <button aria-pressed={!phone} onClick={() => mobile(false)}>
                  Desktop
                </button>
                <button aria-pressed={phone} onClick={() => mobile(true)}>
                  Phone
                </button>
                <button onClick={() => embed(!live)}>
                  {live
                    ? current.shot === undefined
                      ? "Exit live"
                      : "Snapshot"
                    : "Try live"}
                </button>
                <button onClick={() => expand(!large)}>
                  {large ? "Close" : "Expand"}
                </button>
                <a href={current.url} target="_blank" rel="noreferrer">
                  ↗
                </a>
              </nav>
            </header>
            <div key={id + "-" + index + phone + live} className={s.viewport}>
              <div
                style={{
                  maxWidth: phone ? 390 : "100%",
                  margin: "auto",
                  height: "100%",
                }}
              >
                {live ? (
                  <iframe
                    title={current.name}
                    src={current.url}
                    sandbox="allow-scripts"
                    referrerPolicy="no-referrer"
                  />
                ) : current.shot !== undefined ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    alt={item.client + " · " + current.name}
                    src={
                      "/admin/funnels/preview/" +
                      current.shot +
                      "-" +
                      (phone ? "phone" : "wide") +
                      (current.detail ? "-step" : "") +
                      ".jpg"
                    }
                  />
                ) : (
                  <p>
                    No saved preview.{" "}
                    <a href={current.url} target="_blank" rel="noreferrer">
                      Open {current.url} ↗
                    </a>
                  </p>
                )}
              </div>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
