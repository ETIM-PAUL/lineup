"use client";

import { CLUE_COUNT, CLUE_INTERVAL_SECS } from "@lineup/shared";
import { useCase } from "@/lib/case-context";
import { mmss } from "./tones";

/**
 * The newest clue, pinned to the wall: typed on paper, held by a strip of tape. A new clue lands with one small drop,
 * which is the only thing on the screen that moves on its own. The key makes it replay for each clue.
 */
export function LatestClue({ cluesShown, closed = false }: { cluesShown: number; closed?: boolean }) {
  const { clues: CLUES } = useCase();
  const shown = Math.min(cluesShown, CLUE_COUNT);
  if (shown === 0) {
    return (
      <div className="flex h-full min-h-24 items-center border border-dashed border-line px-4 py-3 text-sm text-dim">
        {closed ? "No clues were released in this round." : "The first clue lands the moment the round starts."}
      </div>
    );
  }
  const i = shown - 1;
  return (
    <article key={i} className={`relative ${i > 0 ? "clue-in" : ""}`} aria-label={`Latest clue, number ${i + 1}`}>
      <span className="absolute -top-2 left-6 z-10 h-4 w-14 -rotate-3 bg-tungsten/70" aria-hidden="true" />
      <div className="strip px-4 pb-6 pt-3.5 sm:px-5 sm:pt-4">
        <p className="num mb-1.5 text-xs font-medium text-paper-ink/65">
          Clue {i + 1} of {CLUE_COUNT}
          {CLUES[i]?.kind ? ` · ${CLUES[i]?.kind}` : ""} · at {mmss(i * CLUE_INTERVAL_SECS)}
        </p>
        <p className="font-type text-[0.95rem] leading-snug sm:text-xl">{CLUES[i]?.text}</p>
      </div>
    </article>
  );
}

/** Every clue before the newest, newest first. This is the player's notebook: it is also what a screen reader hears. */
export function ClueLog({ cluesShown }: { cluesShown: number }) {
  const { clues: CLUES } = useCase();
  const shown = Math.min(cluesShown, CLUE_COUNT);
  const earlier = Array.from({ length: Math.max(0, shown - 1) }, (_, k) => shown - 2 - k);
  return (
    <section aria-label="Earlier clues">
      <h2 className="text-2xl">Evidence so far</h2>
      <div role="log" aria-live="polite" aria-relevant="additions" className="mt-2">
        {earlier.length === 0 ? (
          <p className="text-sm text-dim">Earlier clues collect here as the round goes on.</p>
        ) : (
          <ol className="divide-y divide-line/70">
            {earlier.map((i) => (
              <li key={i} className="py-2.5">
                <p className="num text-xs text-dim">
                  Clue {i + 1} · {mmss(i * CLUE_INTERVAL_SECS)}
                </p>
                <p className="mt-0.5 text-sm leading-snug">{CLUES[i]?.text}</p>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}
