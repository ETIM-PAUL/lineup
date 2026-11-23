"use client";

import Link from "next/link";
import { useState } from "react";
import { MOCK_RESULT, SOLUTION, SUSPECTS } from "@/lib/mock-data";
import { Button, ButtonLink } from "./Button";
import { RevealView } from "./RevealView";
import { usd } from "./tones";

const FINAL_ODDS = [0.05, 0.02, 0.86, 0.07];

/** The prototype reveal on mock data. The live one is LiveReveal. */
export function RevealStage() {
  const [run, setRun] = useState(0);
  const [claimed, setClaimed] = useState(false);
  const win = MOCK_RESULT.positions.find((p) => p.suspect === SOLUTION.culprit)!;
  return (
    <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      <h1 className="text-5xl sm:text-6xl">The lights go down</h1>
      <p className="sr-only" role="status">
        {SUSPECTS[SOLUTION.culprit]!.name} is guilty.
      </p>
      <RevealView
        replayKey={run}
        suspects={SUSPECTS}
        culpritSlot={SOLUTION.culprit}
        finalOdds={FINAL_ODDS}
        explanation={SOLUTION.explanation}
        clueNotes={SOLUTION.clueNotes}
        result={{ shares: win.shares, avgEntry: win.cost / win.shares, firstBuyT: win.firstBuyT, spent: MOCK_RESULT.spent, payout: MOCK_RESULT.payout, profit: MOCK_RESULT.profit, deposit: MOCK_RESULT.deposit }}
        actions={
          <>
            <Button className="w-full" disabled={claimed} onClick={() => setClaimed(true)}>
              {claimed ? `Claimed ${usd(MOCK_RESULT.payout)}` : `Claim ${usd(MOCK_RESULT.payout)} and mint your case file`}
            </Button>
            {claimed ? (
              <p className="text-sm">
                Added as <b>Early read</b>.{" "}
                <Link href="/collection" className="underline underline-offset-2">
                  See it in your case files
                </Link>
              </p>
            ) : (
              <p className="text-sm text-dim">One approval claims your payout and mints your case file.</p>
            )}
          </>
        }
      />
      <div className="mt-8 flex flex-wrap gap-3">
        <ButtonLink href="/round/demo">Play another simulated round</ButtonLink>
        <Button variant="quiet" onClick={() => { setRun((r) => r + 1); setClaimed(false); }}>
          Replay the reveal
        </Button>
      </div>
    </main>
  );
}
