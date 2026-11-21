"use client";

import Link from "next/link";
import { useState } from "react";
import { MOCK_RESULT, SOLUTION, SUSPECTS } from "@/lib/mock-data";
import { Button, ButtonLink } from "./Button";
import { LineupWall } from "./LineupWall";
import { TONE, mmss, usd } from "./tones";

const FINAL_ODDS = [0.05, 0.02, 0.86, 0.07];

/**
 * The reveal: the lights drop, a spotlight finds the culprit, the others go dark, the verdict is stamped,
 * then the explanation and the player's result appear. One orchestrated sequence, replayable.
 * With reduced motion the end state shows immediately.
 */
export function RevealStage() {
  const [run, setRun] = useState(0);
  const [claimed, setClaimed] = useState(false);
  const [minted, setMinted] = useState(false);
  const culprit = SUSPECTS[SOLUTION.culprit]!;
  const tone = TONE[culprit.tone];
  const win = MOCK_RESULT.positions.find((p) => p.suspect === SOLUTION.culprit)!;

  return (
    <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      <h1 className="text-5xl sm:text-6xl">The lights go down</h1>
      <p className="sr-only" role="status">
        {culprit.name} is guilty.
      </p>

      <div key={run} className="mt-5">
        <div className="relative">
          <LineupWall prices={FINAL_ODDS} spotlight={SOLUTION.culprit} />
          <div
            className="reveal-stamp pointer-events-none absolute top-[28%] z-40 -translate-x-1/2 border-4 border-tape px-4 py-1 font-display text-5xl font-extrabold text-tape sm:text-7xl"
            style={{ left: `calc(2.5rem + (100% - 5rem) * ${(SOLUTION.culprit + 0.5) / 4})`, background: "rgba(14,36,39,0.85)" }}
          >
            Guilty
          </div>
        </div>

        <div className="reveal-after mt-8 grid gap-8 lg:grid-cols-[minmax(0,1fr)_24rem]">
          <section>
            <h2 className={`text-5xl ${tone.text}`}>{culprit.name} did it.</h2>
            <p className="mt-3 max-w-prose">{SOLUTION.explanation}</p>

            <h3 className="mt-8 text-3xl">How the clues fit</h3>
            <ol className="mt-3 max-w-prose space-y-2 border-l-2 border-line pl-4">
              {SOLUTION.clueNotes.map((n, i) => (
                <li key={i} className="text-sm">
                  <span className="num text-dim">Clue {i + 1} at {mmss(i * 30)}: </span>
                  {n}
                </li>
              ))}
            </ol>
          </section>

          <aside aria-label="Your result" className="space-y-4 self-start border border-line bg-raised p-4">
            <h2 className="text-3xl">Your result</h2>
            <dl className="num space-y-1 text-sm">
              <div className="flex justify-between">
                <dt className="text-dim">Shares of {culprit.name.split(" ")[0]}</dt>
                <dd>{win.shares}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-dim">Average entry price</dt>
                <dd>{usd(win.cost / win.shares)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-dim">First bought at</dt>
                <dd>{mmss(win.firstBuyT)} into the round</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-dim">Total spent on all trades</dt>
                <dd>{usd(MOCK_RESULT.spent)}</dd>
              </div>
              <div className="flex justify-between border-t border-line pt-1 text-base font-bold">
                <dt>Payout</dt>
                <dd>{usd(MOCK_RESULT.payout)}</dd>
              </div>
              <div className="flex justify-between text-base font-bold">
                <dt>Profit on {usd(MOCK_RESULT.deposit)} deposited</dt>
                <dd>
                  <span aria-hidden="true">▲</span> {usd(MOCK_RESULT.profit)}
                  <span className="sr-only"> profit</span>
                </dd>
              </div>
            </dl>

            <div className="space-y-2">
              <Button className="w-full" disabled={claimed} onClick={() => setClaimed(true)}>
                {claimed ? `Claimed ${usd(MOCK_RESULT.payout)}` : `Claim ${usd(MOCK_RESULT.payout)}`}
              </Button>
              <Button variant="quiet" className="w-full" disabled={!claimed || minted} onClick={() => setMinted(true)}>
                {minted ? "Case file minted" : "Mint your case file"}
              </Button>
              {!claimed ? <p className="text-sm text-dim">Claim your payout first. Minting is open to anyone who held the culprit at close.</p> : null}
              {minted ? (
                <p className="text-sm">
                  Added as <b>Early read</b>.{" "}
                  <Link href="/collection" className="underline underline-offset-2">
                    See it in your case files
                  </Link>
                </p>
              ) : null}
            </div>
          </aside>
        </div>
      </div>

      <div className="mt-8 flex flex-wrap gap-3">
        <ButtonLink href="/round">Play another round</ButtonLink>
        <Button variant="quiet" onClick={() => { setRun((r) => r + 1); setClaimed(false); setMinted(false); }}>
          Replay the reveal
        </Button>
      </div>
    </main>
  );
}
