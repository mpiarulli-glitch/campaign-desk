"use client";
import Link from "next/link";
import { useState } from "react";
import {
  blank,
  examples,
  fields,
  script,
  type Saved,
  type Offer,
} from "@/lib/video-script";
import { save, remove } from "@/app/admin/production/scripts/actions";
import Reader from "./Reader";
import s from "./video.module.css";
export default function Studio({ initial }: { initial: Saved[] }) {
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
  const link = active ? "/shoot/" + active.token : "";
  function open(next: Offer, id = 0) {
    if (dirty && !confirm("Discard unsaved edits?")) return;
    setOffer(next);
    setOriginal(next);
    setSelected(id);
    setMsg("");
    setView(false);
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
    <div className={s.root}>
      <main className={s.wrap}>
        <Link href="/admin/production">← Video Production Hub</Link>
        <div className={s.row}>
          <h1>Shoot sheets</h1>
          <button
            className={s.gold}
            disabled={busy}
            onClick={() => open(blank)}
          >
            ＋ New client offer
          </button>
        </div>
        <div className={s.grid}>
          <aside>
            <small>CLIENT LIBRARY</small>
            <input
              type="search"
              value={query}
              placeholder="Find a client or offer"
              aria-label="Find a client or offer"
              onChange={(e) => setQuery(e.target.value)}
            />
            {list
              .filter(({ offer: o }) =>
                (o.client + " " + o.item)
                  .toLowerCase()
                  .includes(query.toLowerCase()),
              )
              .map((x) => (
                <button
                  key={x.id}
                  disabled={busy}
                  aria-pressed={x.id === selected}
                  onClick={() => open(x.offer, x.id)}
                >
                  {x.offer.client}
                  <span>{x.offer.item}</span>
                </button>
              ))}
            {!list.length && <p>Saved offers appear here.</p>}
            <small>STARTER EXAMPLES</small>
            {examples.map((x) => (
              <button key={x.kind} disabled={busy} onClick={() => open(x)}>
                {x.item}
                <span>
                  {x.kind} · {x.deal}
                </span>
              </button>
            ))}
          </aside>
          <section className={s.panel}>
            <div className={s.row}>
              <button aria-pressed={!view} onClick={() => setView(false)}>
                Offer
              </button>
              <button aria-pressed={view} onClick={() => setView(true)}>
                Shoot sheet
              </button>
              <span role="status">
                {msg ||
                  (ready
                    ? "Saved"
                    : dirty
                      ? "Unsaved edits"
                      : offer === examples[0] || offer === examples[1]
                        ? "Example · unsaved"
                        : "New offer")}
              </span>
            </div>
            {ready && (
              <div className={s.row}>
                <button
                  className={s.gold}
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(
                        location.origin + link,
                      );
                      setMsg("Client link copied");
                    } catch {
                      setMsg("Open the client view and copy its address.");
                    }
                  }}
                >
                  Copy client link
                </button>
                <a href={link} target="_blank" rel="noreferrer">
                  Client view ↗
                </a>
              </div>
            )}
            {view ? (
              <>
                <Reader
                  sheet={script(offer)}
                  token={ready ? active.token : ""}
                  mask={ready ? active.mask : 0}
                  version={active?.version || 0}
                  onMask={(mask) =>
                    setList((prev) =>
                      prev.map((x) => (x.id === selected ? { ...x, mask } : x)),
                    )
                  }
                />
              </>
            ) : (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void commit();
                }}
              >
                <fieldset disabled={busy}>
                  <h2>Grand Slam Offer</h2>
                  <div className={s.row}>
                    {(["Service", "Product"] as const).map((kind) => (
                      <button
                        key={kind}
                        type="button"
                        aria-pressed={offer.kind === kind}
                        onClick={() => {
                          setOffer({ ...offer, kind });
                          setMsg("");
                        }}
                      >
                        {kind}
                      </button>
                    ))}
                  </div>
                  <div className={s.form}>
                    {(Object.keys(fields) as (keyof typeof fields)[]).map(
                      (k) => (
                        <label key={k}>
                          {fields[k]}
                          {k === "client" ? " *" : ""}
                          {k === "notes" ? (
                            <textarea
                              rows={3}
                              value={offer.notes}
                              maxLength={4000}
                              onChange={(e) => {
                                setOffer({ ...offer, notes: e.target.value });
                                setMsg("");
                              }}
                            />
                          ) : (
                            <input
                              required={k === "client"}
                              maxLength={180}
                              value={offer[k]}
                              onChange={(e) => {
                                setOffer({ ...offer, [k]: e.target.value });
                                setMsg("");
                              }}
                            />
                          )}
                        </label>
                      ),
                    )}
                  </div>
                  <div className={s.row}>
                    <button className={s.gold} disabled={!offer.client.trim()}>
                      Save offer
                    </button>
                    {active && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            open({ ...offer, client: offer.client + " (copy)" })
                          }
                        >
                          Duplicate
                        </button>
                        <button type="button" onClick={() => commit(true)}>
                          Delete
                        </button>
                      </>
                    )}
                  </div>
                </fieldset>
              </form>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}
