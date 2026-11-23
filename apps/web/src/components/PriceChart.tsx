"use client";

import { CLUE_COUNT, CLUE_INTERVAL_SECS, ROUND_LENGTH_SECS } from "@lineup/shared";
import { useCase } from "@/lib/case-context";
import { TONE, pct } from "./tones";

interface Point {
  t: number;
  p: number[];
}

const W = 600;
const H = 180;

/** Odds over the round, one line per suspect, with a tick where each clue dropped. */
export function PriceChart({ history, t, cluesShown }: { history: Point[]; t: number; cluesShown: number }) {
  const { suspects: SUSPECTS } = useCase();
  const x = (secs: number) => (secs / ROUND_LENGTH_SECS) * W;
  const y = (p: number) => (1 - p) * H;
  const last = history[history.length - 1]?.p ?? [0.25, 0.25, 0.25, 0.25];
  const leader = last.indexOf(Math.max(...last));
  return (
    <figure>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className="surface h-44 w-full"
        role="img"
        aria-label={`Odds over time. ${SUSPECTS[leader]?.name} leads at ${pct(last[leader] ?? 0)}.`}
      >
        {[0.25, 0.5, 0.75].map((p) => (
          <line key={p} x1="0" x2={W} y1={y(p)} y2={y(p)} stroke="var(--wall-line)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
        ))}
        {Array.from({ length: Math.min(cluesShown, CLUE_COUNT) }, (_, i) => (
          <line
            key={i}
            x1={x(i * CLUE_INTERVAL_SECS)}
            x2={x(i * CLUE_INTERVAL_SECS)}
            y1="0"
            y2={H}
            stroke="var(--bone-dim)"
            strokeDasharray="3 5"
            strokeWidth="1"
            vectorEffect="non-scaling-stroke"
          />
        ))}
        {SUSPECTS.map((s, i) => {
          const pts = [...history.map((h) => [h.t, h.p[i] ?? 0] as const), [t, last[i] ?? 0] as const];
          const d = pts.map(([tt, pp], k) => `${k === 0 ? "M" : "L"}${x(tt)} ${y(pp)}`).join(" ");
          return (
            <path
              key={s.id}
              d={d}
              fill="none"
              stroke={TONE[s.tone].hex}
              strokeWidth="2.5"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          );
        })}
      </svg>
      <figcaption className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-dim">
        <span className="flex flex-wrap gap-x-3">
          {SUSPECTS.map((s) => (
            <span key={s.id} className="inline-flex items-center gap-1">
              <span className={`inline-block h-0.5 w-4 ${TONE[s.tone].bg}`} aria-hidden="true" />
              {s.letter} {s.name.split(" ")[0]}
            </span>
          ))}
        </span>
        <span className="num">0:00 to 4:00 · dashed lines are clue drops</span>
      </figcaption>
    </figure>
  );
}
