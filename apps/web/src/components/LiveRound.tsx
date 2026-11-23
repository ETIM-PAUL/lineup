"use client";

import { useMemo } from "react";
import { CaseProvider, MOCK_CASE, suspectsInOrder, type CaseView } from "@/lib/case-context";
import { useLiveRound } from "@/lib/live/use-live-round";
import { ButtonLink } from "./Button";
import { JoinPanel } from "./JoinPanel";
import { RoundView } from "./RoundView";
import { useWallet } from "./WalletProvider";

const NEUTRAL = ["A", "B", "C", "D"].map((l, i) => ({ id: i, name: `Suspect ${l}`, role: "Details come with the case file", opening_statement: "" }));

/** The real round: Solana plus the Ephemeral Rollup, the player's wallet, and a session key for one-tap trading. */
export function LiveRound() {
  const wallet = useWallet();
  const live = useLiveRound({ wallet: wallet.publicKey, sign: wallet.signTransaction });

  const view = useMemo<CaseView>(() => {
    const suspects = live.card
      ? suspectsInOrder(live.card.suspects, live.order)
      : // No case card yet: name the four cards by slot, so "Suspect A" is always the first card on screen.
        suspectsInOrder(NEUTRAL, [0, 1, 2, 3]);
    return {
      title: live.card?.title ?? "A case is open",
      setting: live.card?.setting ?? "",
      suspects,
      clues: (live.market?.clues ?? []).map((text) => ({ text })),
    };
  }, [live.card, live.order, live.market]);

  if (live.phase === "loading") {
    return (
      <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
        <p role="status" className="text-dim">
          Looking for the live round…
        </p>
      </main>
    );
  }
  if (live.phase === "no-round" || !live.state) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <h1 className="text-5xl">No round is open yet</h1>
        <p className="mt-3 text-dim">
          {live.error ?? "A new case opens soon. Meanwhile you can watch a simulated round."}
        </p>
        <ButtonLink href="/round/demo" className="mt-5">
          Watch a simulated round
        </ButtonLink>
      </main>
    );
  }

  const over = live.round && live.round.state !== "scheduled" && live.round.state !== "open";
  const closed = live.state.status === "closed";
  let block: string | null = null;
  if (!wallet.connected) block = null; // the ticket itself offers "Connect wallet to trade"
  else if (live.place === "none") block = "Join the round to trade.";
  else if (live.place === "base") block = "Finish joining to trade.";
  else if (!live.position) block = "Loading your position…";

  return (
    <main className="mx-auto max-w-6xl px-4 py-5 sm:px-6">
      {live.error ? (
        <p role="alert" className="mb-3 border border-tape px-3 py-2 text-sm text-tape">
          {live.error} Retrying…
        </p>
      ) : null}
      <CaseProvider value={view.suspects.length ? view : MOCK_CASE}>
        <RoundView
          state={live.state}
          dispatch={live.dispatch}
          tradeBlock={block}
          notice={live.notice}
          aboveTicket={<JoinPanel live={live} join={live.join} />}
          closedNote={
            <>
              <p className="text-lg">{over ? "This round is over." : "Trading is closed. The culprit is about to be revealed."}</p>
              {closed ? <ButtonLink href="/round/reveal">See who did it</ButtonLink> : null}
            </>
          }
        />
      </CaseProvider>
    </main>
  );
}
