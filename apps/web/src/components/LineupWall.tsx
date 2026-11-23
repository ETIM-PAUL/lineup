"use client";

import { useCase } from "@/lib/case-context";
import { Silhouette } from "./Silhouette";
import { TONE, pct } from "./tones";

/** Height of a figure as a fraction of the wall: 0.3 at 0%, 1.0 at 100%. The ruler uses the same map. */
export const figureScale = (p: number) => 0.3 + 0.7 * Math.min(1, Math.max(0, p));

const RULER = [0.25, 0.5, 0.75, 1];

/**
 * The signature element: four suspects stand against a police-lineup height chart.
 * A taller figure means higher odds. Ruler marks are labelled, so heights can be read as numbers.
 */
export function LineupWall({
  prices,
  selected,
  onSelect,
  animateIn = false,
  spotlight,
  className = "",
}: {
  prices: number[];
  selected?: number;
  onSelect?: (i: number) => void;
  animateIn?: boolean;
  /** Reveal mode: the lights drop and this suspect stays lit. */
  spotlight?: number;
  className?: string;
}) {
  const { suspects: SUSPECTS } = useCase();
  const reveal = spotlight !== undefined;
  return (
    <div
      className={`lamp relative h-[22rem] overflow-hidden border border-line sm:h-[28rem] ${className}`}
      role="group"
      aria-label="Suspect lineup. A taller figure means higher odds."
    >
      <div className="absolute inset-x-10 bottom-0 top-10">
        {RULER.map((p) => (
          <div
            key={p}
            className="absolute inset-x-0 border-t border-line/80"
            style={{ bottom: `${figureScale(p) * 100}%` }}
          >
            <span className="num absolute -top-5 -left-9 text-xs text-dim">{pct(p)}</span>
          </div>
        ))}
        <div className="absolute inset-x-0 bottom-0 h-1 bg-bone/25" />

        <div className="absolute inset-0 grid grid-cols-4">
          {SUSPECTS.map((s, i) => {
            const p = prices[i] ?? 0.25;
            const tone = TONE[s.tone];
            const figure = (
              <div
                className={`absolute bottom-0 flex w-full justify-center transition-[height] duration-700 ease-out ${
                  animateIn ? "rise" : ""
                } ${reveal && spotlight === i ? "reveal-step relative z-30" : ""}`}
                style={{ height: `${figureScale(p) * 100}%` }}
              >
                <span
                  className={`num absolute -top-9 font-display text-4xl font-bold leading-none ${tone.text}`}
                >
                  {pct(p)}
                </span>
                <Silhouette id={s.id} color={tone.hex} className="h-full w-auto max-w-full" />
              </div>
            );
            return (
              <div key={s.id} className="relative">
                {onSelect ? (
                  <button
                    type="button"
                    onClick={() => onSelect(i)}
                    aria-pressed={selected === i}
                    aria-label={`${s.letter}, ${s.name}, ${pct(p)}. Select for trading.`}
                    className={`absolute inset-x-1 inset-y-0 ${
                      selected === i ? "bg-white/[0.06] outline outline-1 outline-offset-0" : "hover:bg-white/[0.04]"
                    }`}
                    style={selected === i ? { outlineColor: tone.hex } : undefined}
                  >
                    {figure}
                  </button>
                ) : (
                  figure
                )}
              </div>
            );
          })}
        </div>
      </div>

      {reveal ? (
        <>
          <div className="reveal-dim pointer-events-none absolute inset-0 z-20 bg-black" />
          <div
            className="reveal-spot pointer-events-none absolute inset-y-0 z-20 w-3/5 -translate-x-1/2"
            style={{
              left: `calc(2.5rem + (100% - 5rem) * ${((spotlight ?? 0) + 0.5) / 4})`,
              clipPath: "polygon(42% 0, 58% 0, 100% 100%, 0 100%)",
              background: "linear-gradient(to bottom, rgba(244,183,63,0.5), rgba(244,183,63,0.05))",
            }}
          />
        </>
      ) : null}
    </div>
  );
}
