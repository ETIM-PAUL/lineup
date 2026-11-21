import { CLUE_COUNT, CLUE_INTERVAL_SECS } from "@lineup/shared";
import { CLUES } from "@/lib/mock-data";
import { mmss } from "./tones";

/** Clues as typed paper strips, newest first. The next clue shows as a dashed placeholder with its timer. */
export function ClueFeed({ cluesShown, t }: { cluesShown: number; t: number }) {
  const shown = Math.min(cluesShown, CLUE_COUNT);
  const nextAt = shown * CLUE_INTERVAL_SECS;
  const items = Array.from({ length: shown }, (_, i) => shown - 1 - i);
  return (
    <section aria-label="Clues">
      <h2 className="mb-3 text-3xl">Evidence</h2>
      <div role="log" aria-live="polite" aria-relevant="additions" className="flex flex-col gap-3">
        {shown < CLUE_COUNT ? (
          <div className="border border-dashed border-line px-3 py-3 text-sm text-dim">
            Clue {shown + 1} drops in <span className="num text-bone">{mmss(nextAt - t)}</span>
          </div>
        ) : null}
        {items.map((i) => (
          <article key={i} className={`strip px-4 pt-3 ${i === shown - 1 && i > 0 ? "clue-in" : ""}`}>
            <p className="num mb-1 text-xs text-paper-ink/70">
              Clue {i + 1} · {CLUES[i]?.kind} · at {mmss(i * CLUE_INTERVAL_SECS)}
            </p>
            <p className="leading-snug">{CLUES[i]?.text}</p>
          </article>
        ))}
      </div>
    </section>
  );
}
