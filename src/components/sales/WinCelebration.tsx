"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { SalesRow } from "@/lib/sales/model";

type Win = {
  id: string;
  owner: string;
  value: number;
  wonAt: string;
  contractMonths?: number | null;
};
type Shown = {
  key: string;
  name: string;
  value: number;
  months: number | null;
  preview: boolean;
};

const POLL_MS = 15_000;
const SHOW_MS = 12_000;
const money = (v: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(v);

const COLORS = [
  "#f5c451",
  "#ff7a59",
  "#4fd1c5",
  "#7aa2ff",
  "#ff5fa2",
  "#ffffff",
];

type Particle = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  color: string;
  size: number;
};
type Rocket = {
  x: number;
  y: number;
  vy: number;
  targetY: number;
  color: string;
};

// Canvas fireworks: rockets rise from the bottom and burst into sparks.
function Fireworks({ until }: { until: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const resize = () => {
      el.width = window.innerWidth * dpr;
      el.height = window.innerHeight * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);
    const rockets: Rocket[] = [];
    const sparks: Particle[] = [];
    let frame = 0;
    let lastLaunch = 0;
    const launch = () => {
      const w = window.innerWidth,
        h = window.innerHeight;
      rockets.push({
        x: w * (0.15 + Math.random() * 0.7),
        y: h,
        vy: -(h / 55 + Math.random() * 4),
        targetY: h * (0.12 + Math.random() * 0.35),
        color: COLORS[Math.floor(Math.random() * COLORS.length)],
      });
    };
    const burst = (x: number, y: number, color: string) => {
      const count = 70 + Math.floor(Math.random() * 40);
      for (let i = 0; i < count; i++) {
        const angle = (Math.PI * 2 * i) / count;
        const speed = 2 + Math.random() * 4.5;
        sparks.push({
          x,
          y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          life: 0,
          max: 55 + Math.random() * 35,
          color: Math.random() < 0.25 ? "#ffffff" : color,
          size: 1.5 + Math.random() * 1.8,
        });
      }
    };
    const tick = (t: number) => {
      const w = window.innerWidth,
        h = window.innerHeight;
      ctx.globalCompositeOperation = "destination-out";
      ctx.fillStyle = "rgba(0,0,0,0.22)";
      ctx.fillRect(0, 0, w, h);
      ctx.globalCompositeOperation = "lighter";
      if (Date.now() < until - 1200 && t - lastLaunch > 260) {
        launch();
        if (Math.random() < 0.4) launch();
        lastLaunch = t;
      }
      for (let i = rockets.length - 1; i >= 0; i--) {
        const r = rockets[i];
        r.y += r.vy;
        r.vy *= 0.985;
        ctx.fillStyle = r.color;
        ctx.beginPath();
        ctx.arc(r.x, r.y, 2.4, 0, Math.PI * 2);
        ctx.fill();
        if (r.y <= r.targetY || r.vy > -1.5) {
          burst(r.x, r.y, r.color);
          rockets.splice(i, 1);
        }
      }
      for (let i = sparks.length - 1; i >= 0; i--) {
        const p = sparks[i];
        p.life++;
        p.vx *= 0.97;
        p.vy = p.vy * 0.97 + 0.06;
        p.x += p.vx;
        p.y += p.vy;
        const alpha = Math.max(0, 1 - p.life / p.max);
        ctx.globalAlpha = alpha;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
        if (p.life >= p.max) sparks.splice(i, 1);
      }
      ctx.globalAlpha = 1;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", resize);
    };
  }, [until]);
  return <canvas ref={canvas} className="win-fireworks" aria-hidden="true" />;
}

function CountUp({ value, animate }: { value: number; animate: boolean }) {
  const [shown, setShown] = useState(animate ? 0 : value);
  useEffect(() => {
    if (!animate) {
      setShown(value);
      return;
    }
    const started = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - started) / 1200);
      const eased = 1 - (1 - t) ** 3;
      setShown(Math.round(value * eased));
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [animate, value]);
  return <>{money(shown)}</>;
}

export function WinCelebration({
  rows,
  apiBase = "/api/sales",
  onWin,
  onCelebrate,
  previewSignal,
  fullContract,
}: {
  rows: SalesRow[];
  apiBase?: string;
  onWin: () => void;
  onCelebrate?: (win: Shown) => void;
  previewSignal: number;
  fullContract: boolean;
}) {
  const [queue, setQueue] = useState<Shown[]>([]);
  const [until, setUntil] = useState(0);
  const [reducedMotion, setReducedMotion] = useState(false);
  const cursor = useRef<string | null>(null);
  const names = useRef(new Map<string, string>());
  const seen = useRef(new Set<string>());
  const onWinRef = useRef(onWin);
  onWinRef.current = onWin;
  const onCelebrateRef = useRef(onCelebrate);
  onCelebrateRef.current = onCelebrate;
  for (const r of rows)
    if (r.rep.userId) names.current.set(r.rep.userId, r.rep.name);

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReducedMotion(media.matches);
    const change = () => setReducedMotion(media.matches);
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);

  // Poll the shared ledger so every open Sales screen celebrates the same win.
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      if (document.visibilityState === "visible") {
        try {
          const query = cursor.current
            ? `?since=${encodeURIComponent(cursor.current)}`
            : "";
          const r = await fetch(`${apiBase}/celebrations${query}`, {
            cache: "no-store",
          });
          if (r.ok) {
            const body: { cursor: string; wins: Win[] } = await r.json();
            cursor.current = body.cursor;
            const fresh = body.wins.filter((w) => !seen.current.has(w.id));
            fresh.forEach((w) => seen.current.add(w.id));
            if (fresh.length && !stopped) {
              setQueue((q) => [
                ...q,
                ...fresh.map((w) => ({
                  key: w.id,
                  name: names.current.get(w.owner) || "The team",
                  value: w.value,
                  months: w.contractMonths || null,
                  preview: false,
                })),
              ]);
              onWinRef.current();
            }
          }
        } catch {
          // A missed poll just means the next one catches up.
        }
      }
      if (!stopped) timer = setTimeout(poll, POLL_MS);
    };
    void poll();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [apiBase]);

  useEffect(() => {
    if (!previewSignal) return;
    const leader = rows[Math.floor(Math.random() * rows.length)];
    setQueue((q) => [
      ...q,
      {
        key: `preview-${previewSignal}`,
        name: leader?.rep.name || "The team",
        value: 3000,
        months: 12,
        preview: true,
      },
    ]);
    // Only a new preview click should trigger this, not a data reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewSignal]);

  const current = queue[0];
  useEffect(() => {
    document.body.classList.toggle("sales-win-open", Boolean(current));
    return () => document.body.classList.remove("sales-win-open");
  }, [current]);
  useEffect(() => {
    if (!current) return;
    onCelebrateRef.current?.(current);
    setUntil(Date.now() + SHOW_MS);
    const t = setTimeout(() => setQueue((q) => q.slice(1)), SHOW_MS);
    return () => clearTimeout(t);
  }, [current]);

  const dismiss = useCallback(() => setQueue((q) => q.slice(1)), []);
  useEffect(() => {
    if (!current) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && dismiss();
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [current, dismiss]);

  if (!current) return null;
  return (
    <div className="win-celebration" onClick={dismiss}>
      {!reducedMotion && <Fireworks until={until} />}
      <div className="win-banner" role="status" aria-live="assertive">
        <span className="win-kicker">
          {current.preview ? "Celebration preview" : "New deal closed"}
        </span>
        <strong>{current.name}</strong>
        <span className="win-line">just closed a deal</span>
        {current.value > 0 && (
          <>
            <em>
              <CountUp
                value={
                  fullContract && current.months
                    ? current.value * current.months
                    : current.value
                }
                animate={!reducedMotion}
              />
            </em>
            {current.months && (
              <span className="win-contract">
                {fullContract
                  ? `Full contract · ${money(current.value)} × ${current.months} months`
                  : `${money(current.value * current.months)} full contract over ${current.months} months`}
              </span>
            )}
          </>
        )}
        <small>One step closer to $10M. Click anywhere to keep going.</small>
      </div>
    </div>
  );
}
