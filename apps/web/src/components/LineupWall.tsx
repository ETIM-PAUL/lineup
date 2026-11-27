"use client";

import { useCase } from "@/lib/case-context";
import { Silhouette } from "./Silhouette";
import { TONE, pct } from "./tones";

/** Height of a figure as a fraction of the wall: 0.3 at 0%, 1.0 at 100%. The ruler uses the same map. */
export const figureScale = (p: number) => 0.3 + 0.7 * Math.min(1, Math.max(0, p));

const RULER = [0.25, 0.5, 0.75, 1];

export interface Plate {
  /** Change in odds, in percentage points, over the last 30 seconds. */
  delta?: number;
  /** Shares the player holds. */
  held?: number;
}

/**
 * The signature element: four suspects stand against a police-lineup height chart.
 * A taller figure means higher odds. Ruler marks are labelled, so heights can be read as numbers.
 *
 * With `plates`, each suspect also gets a name plate on the floor: letter, name, role, movement and what you hold.
 * The whole column is one button, so a thumb can pick a suspect by tapping the figure or the plate.
 */
export function LineupWall({
  prices,
  selected,
  onSelect,
  animateIn = false,
  spotlight,
  plates,
  bare = false,
  className = "",
}: {
  prices: number[];
  selected?: number;
  onSelect?: (i: number) => void;
  animateIn?: boolean;
  /** Reveal mode: the lights drop and this suspect stays lit. */
  spotlight?: number;
  plates?: Plate[];
  /** No background of its own: it stands in whatever room it is placed in. */
  bare?: boolean;
  className?: string;
}) {
  const { suspects: SUSPECTS } = useCase();
  const reveal = spotlight !== undefined;
  const plateH = plates ? "4.75rem" : "0.5rem";
  return (
    <div
      className={`${bare ? "" : "stage"} relative overflow-hidden ${className || "h-[22rem] sm:h-[28rem]"}`}
      style={{ ["--plate" as string]: plateH }}
      role="group"
      aria-label="Suspect lineup. A taller figure means higher odds."
    >
      <div className="absolute inset-x-10 bottom-[var(--plate)] top-10">
        {RULER.map((p) => (
          <div key={p} className="absolute inset-x-0 border-t border-line/60" style={{ bottom: `${figureScale(p) * 100}%` }}>
            <span className="num absolute -left-9 -top-5 text-xs text-dim">{pct(p)}</span>
          </div>
        ))}
      </div>
      <div className={`${bare ? "border-t border-bone/20" : "floor"} absolute inset-x-0 bottom-0 h-[var(--plate)]`} aria-hidden="true" />

      <div className="absolute inset-x-10 bottom-0 top-10 grid grid-cols-4">
        {SUSPECTS.map((s, i) => {
          const p = prices[i] ?? 0.25;
          const tone = TONE[s.tone];
          const on = selected === i;
          const plate = plates?.[i];
          const delta = plate?.delta ?? 0;
          const body = (
            <>
              <span className="relative block flex-1">
                {on ? (
                  <span
                    className="pointer-events-none absolute inset-x-[-6%] bottom-0 h-[70%]"
                    style={{ background: `radial-gradient(ellipse 62% 100% at 50% 100%, ${tone.glow}, transparent 72%)` }}
                    aria-hidden="true"
                  />
                ) : null}
                <span
                  className={`absolute bottom-0 flex w-full justify-center transition-[height] duration-700 ease-out ${animateIn ? "rise" : ""} ${
                    reveal && spotlight === i ? "reveal-step relative z-30" : ""
                  }`}
                  style={{ height: `${figureScale(p) * 100}%` }}
                >
                  <span className={`num absolute -top-9 font-display text-3xl font-bold leading-none sm:text-4xl ${tone.text}`}>{pct(p)}</span>
                  <Silhouette id={s.id} color={tone.hex} className="h-full w-auto max-w-full" />
                </span>
              </span>
              {plates ? (
                <span className="flex h-[var(--plate)] flex-col items-center justify-center gap-0.5 px-1 text-center">
                  <span className="flex max-w-full flex-col items-center gap-0.5 sm:flex-row sm:gap-1.5">
                    <span
                      className={`flex h-6 w-6 shrink-0 items-center justify-center font-display text-lg font-extrabold leading-none text-wall ${tone.bg}`}
                      aria-hidden="true"
                    >
                      {s.letter}
                    </span>
                    <span className={`min-w-0 max-w-full truncate text-sm font-semibold ${on ? "text-bone" : "text-bone/85"}`}>{s.name.split(" ")[0]}</span>
                  </span>
                  <span className="hidden max-w-full truncate text-xs text-dim sm:block">{s.role}</span>
                  <span className="num flex h-4 items-center gap-2 text-xs">
                    {Math.abs(delta) >= 0.5 ? (
                      <span className={delta > 0 ? "text-bone" : "text-tape"}>
                        <span aria-hidden="true">{delta > 0 ? "▲" : "▼"}</span>
                        <span className="sr-only">{delta > 0 ? "up" : "down"}</span> {Math.abs(Math.round(delta))}
                      </span>
                    ) : null}
                    {plate?.held ? <span className="text-dim">hold {plate.held}</span> : null}
                  </span>
                </span>
              ) : null}
            </>
          );
          const cls = `relative flex h-full flex-col ${reveal && spotlight === i ? "z-30" : ""}`;
          return onSelect ? (
            <button
              key={s.id}
              type="button"
              onClick={() => onSelect(i)}
              aria-pressed={on}
              aria-label={`${s.letter}, ${s.name}, ${pct(p)}. Select for trading.`}
              className={`${cls} mx-0.5 transition-colors ${on ? "" : "hover:bg-white/[0.035]"}`}
            >
              {body}
            </button>
          ) : (
            <div key={s.id} className={cls}>
              {body}
            </div>
          );
        })}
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
