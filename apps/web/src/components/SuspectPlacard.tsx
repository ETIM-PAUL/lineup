import type { MockSuspect } from "@/lib/mock-data";
import { TONE, pct } from "./tones";

/** The suspect card: a booking placard with the letter, name, role and live odds. */
export function SuspectPlacard({
  suspect,
  price,
  delta,
  held,
  selected = false,
  onClick,
  showStatement = false,
}: {
  suspect: MockSuspect;
  price: number;
  /** Change in odds, in percentage points, over the last 30 seconds. */
  delta?: number;
  /** Shares the player holds. */
  held?: number;
  selected?: boolean;
  onClick?: () => void;
  showStatement?: boolean;
}) {
  const tone = TONE[suspect.tone];
  const body = (
    <>
      <div className="flex items-start gap-3">
        <span
          className={`flex h-11 w-11 shrink-0 items-center justify-center font-display text-3xl font-extrabold text-wall ${tone.bg}`}
          aria-hidden="true"
        >
          {suspect.letter}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-bold leading-tight">{suspect.name}</p>
          <p className="text-sm text-dim">{suspect.role}</p>
        </div>
        <div className="text-right">
          <p className={`num font-display text-3xl font-bold leading-none ${tone.text}`}>{pct(price)}</p>
          {delta !== undefined && Math.abs(delta) >= 0.5 ? (
            <p className={`num text-sm ${delta > 0 ? "text-bone" : "text-tape"}`}>
              <span aria-hidden="true">{delta > 0 ? "▲" : "▼"}</span>
              <span className="sr-only">{delta > 0 ? "up" : "down"}</span> {Math.abs(Math.round(delta))}
            </p>
          ) : (
            <p className="text-sm text-dim">steady</p>
          )}
        </div>
      </div>
      {showStatement && suspect.statement ? <p className="mt-3 border-l-2 border-line pl-3 text-sm italic text-dim">“{suspect.statement}”</p> : null}
      {held ? <p className="num mt-2 text-sm text-dim">You hold {held} shares</p> : null}
    </>
  );
  const cls = `block w-full border-2 bg-raised p-3 text-left ${selected ? tone.border : "border-line"}`;
  return onClick ? (
    <button type="button" onClick={onClick} aria-pressed={selected} className={`${cls} hover:border-bone/60`}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}
