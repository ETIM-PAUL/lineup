"use client";

import Link from "next/link";
import { useMemo } from "react";
import { prices as lmsrPrices, LMSR_B_USDC } from "@lineup/shared";
import { suspectsInOrder } from "@/lib/case-context";
import { toDisplay } from "@/lib/live/mapping";
import { useReveal } from "@/lib/live/use-reveal";
import { Button, ButtonLink } from "./Button";
import { RevealView } from "./RevealView";
import { usd } from "./tones";
import { useWallet } from "./WalletProvider";

const NEUTRAL = ["A", "B", "C", "D"].map((l, i) => ({ id: i, name: `Suspect ${l}`, role: "", opening_statement: "" }));

/** The real reveal: the verified answer, the player's result, and one button that claims and mints. */
export function LiveReveal() {
  const w = useWallet();
  const r = useReveal({ wallet: w.publicKey, sign: w.signTransaction });

  const suspects = useMemo(() => suspectsInOrder(r.card?.suspects ?? NEUTRAL, r.order), [r.card, r.order]);
  const odds = useMemo(() => {
    const q = r.round?.finalQ ?? [0, 0, 0, 0];
    return lmsrPrices(toDisplay(q, r.order), LMSR_B_USDC);
  }, [r.round, r.order]);

  if (r.phase === "loading") {
    return (
      <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
        <p role="status" className="text-dim">Looking for the round…</p>
      </main>
    );
  }
  const round = r.round;
  if (r.phase === "no-round" || !round) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <h1 className="text-5xl">No round to reveal yet</h1>
        <ButtonLink href="/round" className="mt-5">Go to the live round</ButtonLink>
      </main>
    );
  }

  const done = round.state === "revealed" || round.state === "settled";
  if (!done || round.winner === null) {
    const waiting = round.state === "closed";
    return (
      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <h1 className="text-5xl">{waiting ? "Trading is closed" : "This round is still being played"}</h1>
        <p className="mt-3 text-dim" role="status">
          {waiting ? "The answer is revealed as soon as the case is opened. This page updates by itself." : round.state === "refund" ? "This round is being refunded. Your deposit comes back in full." : "The reveal comes after trading closes."}
        </p>
        <ButtonLink href="/round" className="mt-5">Back to the round</ButtonLink>
      </main>
    );
  }

  const slot = r.order.indexOf(round.winner);
  const result = r.result
    ? { shares: r.result.culpritShares, avgEntry: r.result.avgEntry, firstBuyT: r.result.firstBuyT, spent: r.result.totalCostHeld, payout: r.result.payout, profit: r.result.profit, deposit: r.result.deposit }
    : null;

  let proof: React.ReactNode = null;
  if (r.bundle) proof = "Checked: every clue and the culprit match what was sealed on Solana before the round began.";
  else if (r.bundleProblems?.length) proof = <span className="text-tape">Warning: the published answer does not match what was sealed. {r.bundleProblems[0]}</span>;

  const claimed = r.place === "none" && r.receipt === null && r.caseFile !== null;
  const nothing = r.place === "none" && !r.caseFile && r.receipt === null;

  let actions: React.ReactNode;
  if (!w.connected) {
    actions = <Button className="w-full" onClick={w.connect}>Connect wallet to claim</Button>;
  } else if (claimed || (r.place === "none" && r.receipt === null && r.result === null && r.caseFile)) {
    actions = (
      <p className="text-sm">
        Claimed. Your case file is <b>{r.caseFile!.variant === "earlyRead" ? "Early read" : r.caseFile!.variant === "closeCall" ? "Close call" : "Plain file"}</b>.{" "}
        <Link href="/collection" className="underline underline-offset-2">See it in your case files</Link>
      </p>
    );
  } else if (nothing) {
    actions = <p className="text-sm text-dim">This wallet has nothing to claim in this round. If you played with another wallet, connect that one.</p>;
  } else if (r.place === "rollup") {
    actions = (
      <>
        <p className="text-sm text-dim">Your position is still on the fast lane. Bring it back to Solana, then claim.</p>
        <Button className="w-full" disabled={r.step !== null} onClick={r.bringHome}>{r.step ?? "Bring my position back"}</Button>
      </>
    );
  } else if (r.result) {
    const mint = r.result.eligible && !r.caseFile && r.collection;
    actions = (
      <>
        <Button className="w-full" disabled={r.step !== null} onClick={r.claim}>
          {r.step ?? (mint ? `Claim ${usd(r.result.payout)} and mint your case file` : `Claim ${usd(r.result.payout)}`)}
        </Button>
        <p className="text-sm text-dim">
          {mint ? `You held the culprit, so you also get a case file: ${r.result.variant}. One approval does both.` : r.result.eligible ? "Your case file is not available yet." : "Case files go to players who held the culprit at close."}
        </p>
      </>
    );
  } else {
    actions = <p className="text-sm text-dim" role="status">Loading your result…</p>;
  }

  return (
    <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      <h1 className="text-5xl sm:text-6xl">The lights go down</h1>
      <p className="sr-only" role="status">{suspects[slot]?.name} is guilty.</p>
      <RevealView
        suspects={suspects}
        culpritSlot={slot}
        finalOdds={odds}
        explanation={r.bundle?.solution.explanation ?? null}
        clueNotes={r.bundle?.solution.clue_notes ?? null}
        result={result}
        proofNote={proof}
        actions={
          <>
            {actions}
            <p className="min-h-5 text-sm text-dim" role="status">{r.notice ?? ""}</p>
          </>
        }
      />
      <div className="mt-8 flex flex-wrap gap-3">
        <ButtonLink href="/round">Play another round</ButtonLink>
        <ButtonLink href="/collection" variant="quiet">My case files</ButtonLink>
      </div>
    </main>
  );
}
