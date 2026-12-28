"use client";
import { useState, useRef } from "react";
import { suggestedMix, type Sheet } from "@/lib/video-script";
import { checkShot } from "@/app/shoot/[token]/actions";
import s from "./video.module.css";
export default function Reader({
  sheet,
  token,
  mask,
  version,
  onMask,
  initialHook,
  onHook,
}: {
  sheet: Sheet;
  token: string;
  mask: number;
  version: number;
  initialHook?: number;
  onHook?: (i: number) => void;
  onMask?: (n: number) => void;
}) {
  const [mode, setMode] = useState(initialHook === undefined ? 0 : 2),
    [mix, setMix] = useState(suggestedMix(initialHook ?? 0)),
    [cues, setCues] = useState(true),
    [index, setIndex] = useState(0),
    [bits, setBits] = useState(mask),
    [busy, setBusy] = useState(false),
    [msg, setMsg] = useState(""),
    [size, setSize] = useState(36);
  const dialog = useRef<HTMLDialogElement>(null);
  function changeMix(next: number[]) {
    setMix(next);
    onHook?.(next[0]);
    setMsg("");
  }
  const rows = sheet.groups.flatMap((group, i) =>
    mode === 2 ? [group[mix[i]]] : group.slice(0, mode === 0 ? 7 : 10),
  );
  const current = rows[index] || rows[0];
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(
        [
          sheet.client + " · " + sheet.item,
          ...rows.map((r) =>
            [
              [r.label, r.angle, r.framing, r.timing]
                .filter(Boolean)
                .join(" · "),
              ...(cues
                ? [(r.hook ? "Visual hook (0–2s): " : "Camera: ") + r.camera]
                : []),
              r.hook ? "Spoken hook: " + r.line : r.line,
              ...(cues ? ["On screen: " + r.text] : []),
            ].join("\n"),
          ),
          "Proof B-roll",
          ...sheet.shots.map((t, i) => (bits & (1 << i) ? "✓ " : "□ ") + t),
        ].join("\n\n"),
      );
      setMsg("Sheet copied");
    } catch {
      setMsg("Clipboard unavailable. Select the sheet text to copy.");
    }
  };
  const toggle = async (i: number, done: boolean) => {
    setBusy(true);
    try {
      const n = await checkShot(token, version, i, done);
      if (n === null) throw Error();
      setBits(n);
      onMask?.(n);
      setMsg("");
    } catch {
      setMsg("Checklist didn’t save. Reload the sheet and try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={s.root}>
      <section className={s.reader}>
        <small>MEG / META SHOOT SHEET</small>
        <h1>{sheet.client}</h1>
        <p>{sheet.item}</p>
        <div className={s.row}>
          {["Starter 7", "All 10", "Single mix"].map((t, i) => (
            <button
              key={t}
              aria-pressed={mode === i}
              onClick={() => {
                setMode(i);
                setIndex(0);
                setMsg("");
              }}
            >
              {t}
            </button>
          ))}
        </div>
        {mode === 2 ? (
          <div className={s.row}>
            {sheet.groups.map((group, i) => (
              <select
                key={i}
                aria-label={["Hook", "Body", "CTA"][i]}
                value={mix[i]}
                onChange={(e) =>
                  changeMix(
                    i === 0
                      ? suggestedMix(Number(e.target.value))
                      : mix.map((m, j) =>
                          i === j ? Number(e.target.value) : m,
                        ),
                  )
                }
              >
                {group.map((r, j) => (
                  <option key={j} value={j}>
                    {r.label}
                    {r.angle && " · " + r.angle}
                  </option>
                ))}
              </select>
            ))}
            <button
              onClick={() =>
                changeMix(
                  sheet.groups.map((g) => Math.floor(Math.random() * g.length)),
                )
              }
            >
              Shuffle
            </button>
          </div>
        ) : (
          <p>
            Record each take separately. Combine one hook, one body and one CTA.
          </p>
        )}
        <div className={s.row}>
          <button className={s.gold} onClick={copy}>
            Copy sheet
          </button>
          <button
            onClick={() => {
              setIndex(0);
              dialog.current?.showModal();
            }}
          >
            ▶ Teleprompter
          </button>
          <label>
            <input
              type="checkbox"
              checked={cues}
              onChange={(e) => setCues(e.target.checked)}
            />{" "}
            Camera & text cues
          </label>
        </div>
        <div role="status">{msg}</div>
        <details className={s.card}>
          <summary>
            Proof B-roll ·{" "}
            {sheet.shots.filter((_, i) => bits & (1 << i)).length}/6
          </summary>
          {sheet.shots.map((t, i) => (
            <label key={t}>
              <input
                type="checkbox"
                disabled={!token || busy}
                checked={!!(bits & (1 << i))}
                onChange={(e) => toggle(i, e.target.checked)}
              />{" "}
              {t}
            </label>
          ))}
          {!token && <p>Save the offer to track shots.</p>}
        </details>
        {rows.map((r, i) => (
          <article className={s.card} key={r.label}>
            <small>
              {r.label}
              {r.angle && " · " + r.angle + " · " + r.framing} &nbsp; {r.timing}
            </small>
            {cues && r.hook && (
              <>
                <div className={s.cue}>Visual hook · 0–2 sec</div>
                <p>{r.camera}</p>
                <div className={s.cue}>Spoken hook</div>
              </>
            )}
            <p>{r.line}</p>
            {cues && (
              <div>
                {!r.hook && (
                  <>
                    Camera · {r.camera}
                    <br />
                  </>
                )}
                On screen · {r.text}
              </div>
            )}
            <button
              onClick={() => {
                setIndex(i);
                dialog.current?.showModal();
              }}
            >
              Read take ↗
            </button>
          </article>
        ))}
        <dialog className={s.prompt} ref={dialog}>
          <div className={s.stage}>
            <div className={s.row}>
              <button
                className={s.gold}
                onClick={() => dialog.current?.close()}
              >
                Exit
              </button>
              <button onClick={() => setSize(Math.max(22, size - 4))}>
                A−
              </button>
              <button onClick={() => setSize(Math.min(72, size + 4))}>
                A+
              </button>{" "}
              {index + 1} / {rows.length}
            </div>
            <div key={index} className={s.words}>
              <small>
                {current.label} · {current.timing}
              </small>
              {cues && current.hook && (
                <div className={s.direction}>
                  {current.framing} · {current.camera}
                </div>
              )}
              <p style={{ fontSize: size }}>{current.line}</p>
              {cues && (
                <small>
                  {!current.hook && (
                    <>
                      Camera · {current.camera}
                      <br />
                    </>
                  )}
                  Text · {current.text}
                </small>
              )}
            </div>
            <div className={s.row}>
              <button disabled={!index} onClick={() => setIndex(index - 1)}>
                ← Previous
              </button>
              <button
                onClick={() =>
                  index === rows.length - 1
                    ? dialog.current?.close()
                    : setIndex(index + 1)
                }
              >
                {index === rows.length - 1 ? "Finish" : "Next take →"}
              </button>
            </div>
          </div>
        </dialog>
      </section>
    </div>
  );
}
