"use client";

import { useCase } from "@/lib/case-context";
import { TONE, pct } from "./tones";

interface Point {
  t: number;
  p: number[];
}

function Sparkline({ points, i, hex }: { points: Point[]; i: number; hex: string }) {
  const recent = points.slice(-40);
  if (recent.length < 2) return <div className="h-6" />;
  const d = recent
    .map((pt, k) => `${k === 0 ? "M" : "L"}${(k / (recent.length - 1)) * 100} ${24 - (pt.p[i] ?? 0) * 24}`)
    .join(" ");
  return (
    <svg viewBox="0 0 100 24" preserveAspectRatio="none" className="h-6 w-full" aria-hidden="true">
      <path d={d} fill="none" stroke={hex} strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** Odds at a glance: percent, change over the last 30 s, and a sparkline per suspect. */
export function PriceTicker({ history, t }: { history: Point[]; t: number }) {
  const { suspects: SUSPECTS } = useCase();
  const now = history[history.length - 1]?.p ?? [0.25, 0.25, 0.25, 0.25];
  const then = [...history].reverse().find((h) => h.t <= t - 30)?.p ?? history[0]?.p ?? now;
  return (
    <ul className="grid grid-cols-2 gap-px border border-line bg-line sm:grid-cols-4" aria-label="Current odds">
      {SUSPECTS.map((s, i) => {
        const tone = TONE[s.tone];
        const delta = ((now[i] ?? 0) - (then[i] ?? 0)) * 100;
        return (
          <li key={s.id} className="bg-wall px-3 py-2">
            <div className="flex items-baseline justify-between gap-2">
              <span className="truncate text-sm">
                <span className={`font-bold ${tone.text}`}>{s.letter}</span> {s.name.split(" ")[0]}
              </span>
              <span className={`num text-sm ${delta >= 0.5 ? "text-bone" : delta <= -0.5 ? "text-tape" : "text-dim"}`}>
                {Math.abs(delta) < 0.5 ? "steady" : `${delta > 0 ? "▲" : "▼"} ${Math.abs(Math.round(delta))}`}
              </span>
            </div>
            <p className={`num font-display text-3xl font-bold leading-tight ${tone.text}`}>{pct(now[i] ?? 0)}</p>
            <Sparkline points={history} i={i} hex={tone.hex} />
          </li>
        );
      })}
    </ul>
  );
}
