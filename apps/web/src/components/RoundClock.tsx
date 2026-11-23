import { CLUE_COUNT, CLUE_INTERVAL_SECS, ROUND_LENGTH_SECS } from "@lineup/shared";
import { mmss } from "./tones";

/**
 * The clock on the wall: time left, what trading is doing right now, and the eight clue pins.
 * A pin is filled once its clue has landed; the next one is hollow and says when it comes.
 */
export function RoundClock({
  t,
  cluesShown,
  pauseUntil,
  closed,
}: {
  t: number;
  cluesShown: number;
  pauseUntil: number;
  closed: boolean;
}) {
  const left = Math.max(0, ROUND_LENGTH_SECS - t);
  const shown = Math.min(cluesShown, CLUE_COUNT);
  const paused = !closed && t < pauseUntil;
  const nextIn = shown < CLUE_COUNT ? shown * CLUE_INTERVAL_SECS - t : null;
  const urgent = !closed && left <= 30;

  let status: React.ReactNode;
  if (closed) status = <span className="text-dim">Trading has stopped</span>;
  else if (paused) status = <span className="font-semibold text-tungsten">New clue. Trading resumes in {Math.ceil(pauseUntil - t)}s</span>;
  else status = (
    <span className="text-bone/90">
      <span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-mint align-middle" aria-hidden="true" />
      Trading open
    </span>
  );

  return (
    <div className="flex min-w-0 items-center justify-between gap-4 md:block">
      <div className="flex items-end gap-2">
        <p
          className={`num font-display text-6xl font-extrabold leading-[0.8] sm:text-7xl md:text-8xl ${urgent ? "text-tape" : "text-bone"}`}
          role="timer"
          aria-label={closed ? "Closed" : `${mmss(left)} left`}
        >
          {closed ? "0:00" : mmss(left)}
        </p>
        <p className="pb-0.5 text-sm leading-tight text-dim">{closed ? "closed" : "left"}</p>
      </div>
      <div className="min-w-0 text-right md:text-left">
        <p className="text-sm md:mt-3" aria-live="polite">
          {status}
        </p>
        <div className="mt-2 flex items-center justify-end gap-1.5 md:mt-3 md:justify-start" aria-hidden="true">
          {Array.from({ length: CLUE_COUNT }, (_, i) => (
            <span
              key={i}
              className={`h-2.5 w-2.5 ${i < shown ? "bg-bone" : i === shown && !closed ? "border border-bone" : "border border-line"}`}
            />
          ))}
        </div>
        <p className="mt-1.5 text-xs text-dim">
          {closed
            ? `${shown} of ${CLUE_COUNT} clues were released`
            : nextIn === null
              ? `All ${CLUE_COUNT} clues are out`
              : nextIn > 0
                ? `Clue ${shown + 1} of ${CLUE_COUNT} in ${mmss(nextIn)}`
                : `Clue ${shown + 1} of ${CLUE_COUNT} is on its way`}
        </p>
      </div>
    </div>
  );
}
