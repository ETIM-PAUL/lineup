import { CLUE_COUNT, CLUE_INTERVAL_SECS, ROUND_LENGTH_SECS } from "@lineup/shared";
import { mmss } from "./tones";

/** The countdown: time left, a tape that fills as the round runs, and a tick for each of the 8 clues. */
export function EvidenceTape({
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
  const paused = !closed && t < pauseUntil;
  return (
    <div className="border border-line bg-raised px-4 py-3">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-1">
        <p className="num font-display text-6xl font-extrabold leading-none" aria-label={`${mmss(left)} left`} role="timer">
          {closed ? "Closed" : mmss(left)}
        </p>
        <p className="text-sm text-dim">
          {closed ? "Trading has stopped" : `Clue ${Math.min(cluesShown, CLUE_COUNT)} of ${CLUE_COUNT}`}
        </p>
        <p
          className={`min-w-44 text-right text-sm ${paused ? "text-tungsten" : "text-dim"}`}
          aria-live="polite"
        >
          {closed ? "" : paused ? `New clue. Trading resumes in ${Math.ceil(pauseUntil - t)}s` : "Trading open"}
        </p>
      </div>
      <div className="relative mt-3 h-3 bg-silhouette" aria-hidden="true">
        <div className="absolute inset-y-0 left-0 bg-tungsten" style={{ width: `${Math.min(100, Math.max(0, (t / ROUND_LENGTH_SECS) * 100))}%` }} />
        {Array.from({ length: CLUE_COUNT }, (_, i) => (
          <span
            key={i}
            className={`absolute -top-1 h-5 w-0.5 ${i < cluesShown ? "bg-bone" : "bg-line"}`}
            style={{ left: `${((i * CLUE_INTERVAL_SECS) / ROUND_LENGTH_SECS) * 100}%` }}
          />
        ))}
      </div>
    </div>
  );
}
