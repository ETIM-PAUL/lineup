"use client";

import { CLUE_COUNT, CLUE_INTERVAL_SECS } from "@lineup/shared";
import { useCase } from "@/lib/case-context";
import { mmss } from "./tones";

/** Clues as typed paper strips, newest first. The next clue shows as a dashed placeholder with its timer. */
export function ClueFeed({ cluesShown, t, closed = false }: { cluesShown: number; t: number; closed?: boolean }) {
  const { clues: CLUES } = useCase();
  const shown = Math.min(cluesShown, CLUE_COUNT);
  const nextAt = shown * CLUE_INTERVAL_SECS;
  const items = Array.from({ length: shown }, (_, i) => shown - 1 - i);
  return (
    <section aria-label="Clues">
      <h2 className="mb-3 text-3xl">Evidence</h2>
      <div role="log" aria-live="polite" aria-relevant="additions" className="flex flex-col gap-3">
        {!closed && shown < CLUE_COUNT ? (
          <div className="border border-dashed border-line px-3 py-3 text-sm text-dim">
            {t < nextAt ? (
              <>
                Clue {shown + 1} drops in <span className="num text-bone">{mmss(nextAt - t)}</span>
              </>
            ) : (
              `Clue ${shown + 1} is on its way…`
            )}
          </div>
        ) : null}
        {closed && shown === 0 ? <p className="border border-dashed border-line px-3 py-3 text-sm text-dim">No clues were released in this round.</p> : null}
        {items.map((i) => (
          <article key={i} className={`strip px-4 pt-3 ${i === shown - 1 && i > 0 ? "clue-in" : ""}`}>
            <p className="num mb-1 text-xs text-paper-ink/70">
              Clue {i + 1} · {CLUES[i]?.kind ? `${CLUES[i]?.kind} · ` : ""}at {mmss(i * CLUE_INTERVAL_SECS)}
            </p>
            <p className="leading-snug">{CLUES[i]?.text}</p>
          </article>
        ))}
      </div>
    </section>
  );
}
