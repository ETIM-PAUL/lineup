"use client";

import { LineupWall } from "./LineupWall";
import { TONE, mmss, usd } from "./tones";
import type { MockSuspect } from "@/lib/mock-data";

export interface ResultView {
  /** Shares of the culprit held at close. */
  shares: number;
  avgEntry: number | null;
  firstBuyT: number | null;
  /** Total cost basis across everything still held. */
  spent: number;
  payout: number;
  profit: number;
  deposit: number;
}

/**
 * The reveal: the lights drop, a spotlight finds the culprit, the others go dark, the verdict is stamped, then the
 * explanation and the player's result appear. One orchestrated sequence. With reduced motion the end state shows at once.
 * Presentational: the prototype and the live screen both feed it.
 */
export function RevealView({
  suspects,
  culpritSlot,
  finalOdds,
  explanation,
  clueNotes,
  result,
  actions,
  proofNote,
  replayKey = 0,
}: {
  suspects: MockSuspect[];
  culpritSlot: number;
  finalOdds: number[];
  explanation: string | null;
  clueNotes: string[] | null;
  result: ResultView | null;
  actions: React.ReactNode;
  /** Says whether the answer was checked against what was sealed. */
  proofNote?: React.ReactNode;
  replayKey?: number;
}) {
  const culprit = suspects[culpritSlot]!;
  const tone = TONE[culprit.tone];
  const first = culprit.name.split(" ")[0];
  return (
    <div key={replayKey} className="mt-5">
      <div className="relative">
        <LineupWall prices={finalOdds} spotlight={culpritSlot} />
        <div
          className="reveal-stamp pointer-events-none absolute top-[28%] z-40 -translate-x-1/2 border-4 border-tape px-4 py-1 font-display text-5xl font-extrabold text-tape sm:text-7xl"
          style={{ left: `calc(2.5rem + (100% - 5rem) * ${(culpritSlot + 0.5) / 4})`, background: "rgba(14,36,39,0.85)" }}
        >
          Guilty
        </div>
      </div>

      <div className="reveal-after mt-8 grid gap-8 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <section>
          <h2 className={`text-5xl ${tone.text}`}>{culprit.name} did it.</h2>
          {explanation ? (
            <p className="mt-3 max-w-prose">{explanation}</p>
          ) : (
            <p className="mt-3 max-w-prose text-dim">The write-up is being checked against what was sealed before the round…</p>
          )}
          {proofNote ? <p className="mt-2 max-w-prose text-sm text-dim">{proofNote}</p> : null}

          {clueNotes ? (
            <>
              <h3 className="mt-8 text-3xl">How the clues fit</h3>
              <ol className="mt-3 max-w-prose space-y-2 border-l-2 border-line pl-4">
                {clueNotes.map((n, i) => (
                  <li key={i} className="text-sm">
                    <span className="num text-dim">Clue {i + 1} at {mmss(i * 30)}: </span>
                    {n}
                  </li>
                ))}
              </ol>
            </>
          ) : null}
        </section>

        <aside aria-label="Your result" className="surface space-y-4 self-start p-5">
          <h2 className="text-2xl">Your result</h2>
          {result ? (
            <p className={`font-display text-7xl font-extrabold leading-none ${result.profit < 0 ? "text-tape" : "text-bone"}`}>
              <span aria-hidden="true">{result.profit < 0 ? "▼" : "▲"}</span> {usd(Math.abs(result.profit))}
              <span className="sr-only">{result.profit < 0 ? " loss" : " profit"}</span>
              <span className="mt-1 block font-sans text-sm font-normal text-dim">
                {result.profit < 0 ? "lost" : "won"} on {usd(result.deposit)} deposited
              </span>
            </p>
          ) : null}
          {result ? (
            <dl className="num space-y-1 text-sm">
              <div className="flex justify-between">
                <dt className="text-dim">Shares of {first}</dt>
                <dd>{result.shares}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-dim">Average entry price</dt>
                <dd>{result.avgEntry === null ? "–" : usd(result.avgEntry)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-dim">First bought at</dt>
                <dd>{result.firstBuyT === null ? "–" : `${mmss(result.firstBuyT)} into the round`}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-dim">Total spent on what you hold</dt>
                <dd>{usd(result.spent)}</dd>
              </div>
              <div className="flex justify-between border-t border-line pt-1 text-base font-bold">
                <dt>Payout</dt>
                <dd>{usd(result.payout)}</dd>
              </div>
            </dl>
          ) : (
            <p className="text-sm text-dim">Connect the wallet you played with to see your result.</p>
          )}
          <div className="space-y-2">{actions}</div>
        </aside>
      </div>
    </div>
  );
}
