"use client";
import { useRef, useState } from "react";
import type { Clip } from "@/lib/film";
import s from "./video.module.css";
type Take = Pick<Clip, "kind" | "text">;
export function Prompter({
  takes,
  start = 0,
  label = "Teleprompter",
}: {
  takes: Take[];
  start?: number;
  label?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [i, set] = useState(start),
    [size, resize] = useState(36);
  const current = takes[i] || takes[0];
  if (!current) return null;
  return (
    <>
      <button
        onClick={() => {
          set(start);
          ref.current?.showModal();
        }}
      >
        {label}
      </button>
      <dialog aria-label="Teleprompter" ref={ref} className={s.prompt}>
        <div className={s.stage}>
          <div className={s.row}>
            <button className={s.gold} onClick={() => ref.current?.close()}>
              Exit
            </button>
            <button onClick={() => resize(Math.max(20, size - 4))}>A−</button>
            <button onClick={() => resize(Math.min(72, size + 4))}>A+</button>
            {i + 1} / {takes.length}
          </div>
          <div key={i} className={s.words}>
            <small>{current.kind}</small>
            <p style={{ fontSize: size }}>{current.text}</p>
          </div>
          <div className={s.row}>
            <button disabled={!i} onClick={() => set(i - 1)}>
              ← Previous
            </button>
            <button
              onClick={() =>
                i + 1 === takes.length ? ref.current?.close() : set(i + 1)
              }
            >
              {i + 1 === takes.length ? "Finish" : "Next take →"}
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
export default function Takes({
  client,
  takes,
}: {
  client: string;
  takes: Take[];
}) {
  return (
    <main className={s.root}>
      <section className={s.reader}>
        <small>MEG · VIDEO PRODUCTION</small>
        <h1>{client}</h1>
        <p>{takes.length} spoken takes. Record each one separately.</p>
        <Prompter takes={takes} />
        {takes.map((t, i) => (
          <article className={s.card} key={i}>
            <small>
              {i + 1} · {t.kind}
            </small>
            <p>{t.text}</p>
            <Prompter takes={takes} start={i} label="Read take ↗" />
          </article>
        ))}
      </section>
    </main>
  );
}
