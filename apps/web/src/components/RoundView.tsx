"use client";

import { useState } from "react";
import { useCase } from "@/lib/case-context";
import { currentPrices, type Action, type RoundState } from "@/lib/mock-round";
import { ClueFeed } from "./ClueFeed";
import { EvidenceTape } from "./EvidenceTape";
import { LineupWall } from "./LineupWall";
import { PositionSummary } from "./PositionSummary";
import { PriceChart } from "./PriceChart";
import { PriceTicker } from "./PriceTicker";
import { SuspectPlacard } from "./SuspectPlacard";
import { TradeTicket } from "./TradeTicket";

/**
 * The live round screen, as a pure view of a `RoundState`. The prototype feeds it a simulated round and the live
 * screen feeds it the Ephemeral Rollup, so both look and behave the same.
 */
export function RoundView({
  state,
  dispatch,
  closedNote,
  aboveTicket,
  tradeBlock,
  notice,
}: {
  state: RoundState;
  dispatch: (a: Action) => void;
  /** Shown when trading has closed (a link to the reveal, for example). */
  closedNote?: React.ReactNode;
  /** Join and wallet steps, shown above the trade ticket. */
  aboveTicket?: React.ReactNode;
  /** Why the player cannot trade right now (not joined, not connected...). */
  tradeBlock?: string | null;
  notice?: string | null;
}) {
  const { title, setting, suspects: SUSPECTS } = useCase();
  const [selected, setSelected] = useState(0);
  const closed = state.status === "closed";
  const prices = currentPrices(state);
  const then = [...state.history].reverse().find((h) => h.t <= state.t - 30)?.p ?? state.history[0]?.p ?? prices;

  return (
    <>
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-5xl sm:text-6xl">{title}</h1>
        <p className="text-sm text-dim">{setting}</p>
      </div>

      <EvidenceTape t={state.t} cluesShown={state.cluesShown} pauseUntil={state.pauseUntil} closed={closed} />

      {closed ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-2 border-tungsten bg-raised p-4">
          {closedNote}
        </div>
      ) : null}

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="min-w-0 space-y-4 lg:col-start-1">
          <PriceTicker history={state.history} t={state.t} />
          <LineupWall prices={prices} selected={selected} onSelect={setSelected} animateIn />
        </div>

        <div className="min-w-0 space-y-6 lg:col-start-2 lg:row-span-3 lg:row-start-1 lg:sticky lg:top-4 lg:self-start">
          {aboveTicket}
          <TradeTicket state={state} dispatch={dispatch} suspect={selected} onSuspect={setSelected} blockedBy={tradeBlock} notice={notice} />
          <ClueFeed cluesShown={state.cluesShown} t={state.t} closed={closed} />
        </div>

        <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:col-start-1">
          {SUSPECTS.map((s, i) => (
            <SuspectPlacard
              key={s.id}
              suspect={s}
              price={prices[i] ?? 0}
              delta={((prices[i] ?? 0) - (then[i] ?? 0)) * 100}
              held={state.pos.shares[i]}
              selected={selected === i}
              onClick={() => setSelected(i)}
              showStatement
            />
          ))}
        </div>

        <div className="min-w-0 space-y-6 lg:col-start-1">
          <section aria-label="Odds over time">
            <h2 className="mb-2 text-3xl">Odds over time</h2>
            <PriceChart history={state.history} t={state.t} cluesShown={state.cluesShown} />
          </section>
          <PositionSummary state={state} />
        </div>
      </div>
    </>
  );
}
