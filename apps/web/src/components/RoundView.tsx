"use client";

import { useState } from "react";
import { useCase } from "@/lib/case-context";
import { currentPrices, type Action, type RoundState } from "@/lib/mock-round";
import { ClueLog, LatestClue } from "./ClueFeed";
import { LineupWall, type Plate } from "./LineupWall";
import { PositionSummary } from "./PositionSummary";
import { PriceChart } from "./PriceChart";
import { RoundClock } from "./RoundClock";
import { SuspectPlacard } from "./SuspectPlacard";
import { TradeTicket } from "./TradeTicket";

/**
 * The live round screen, as a pure view of a `RoundState`. The prototype feeds it a simulated round and the live
 * screen feeds it the Ephemeral Rollup, so both look and behave the same.
 *
 * The wall is the screen: the clock, the newest clue and the four suspects all stand in one room. Picking a suspect is
 * tapping their figure; the trade panel (a dock on a phone) already knows who you picked.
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
  /** Join and wallet steps, shown above the wall until the player is in. */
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
  const plates: Plate[] = SUSPECTS.map((_, i) => ({ delta: ((prices[i] ?? 0) - (then[i] ?? 0)) * 100, held: state.pos.shares[i] }));

  return (
    <div className="pb-64 lg:pb-0">
      {aboveTicket ? <div className="mb-4">{aboveTicket}</div> : null}

      <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h1 className="text-3xl sm:text-6xl">{title}</h1>
        {setting ? <p className="hidden text-sm text-dim sm:block">{setting}</p> : null}
      </div>

      {closed ? <div className="mb-4 flex flex-wrap items-center justify-between gap-3 bg-tungsten px-4 py-3 text-wall [&_a]:!bg-wall [&_a]:!text-bone">{closedNote}</div> : null}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_23rem] lg:items-start">
        <div className="min-w-0 space-y-6">
          <div className="stage overflow-hidden">
            <div className="grid gap-3 px-4 pt-5 sm:px-6 md:grid-cols-[15rem_minmax(0,1fr)] md:items-start md:gap-5">
              <div className="max-md:order-2">
                <RoundClock t={state.t} cluesShown={state.cluesShown} pauseUntil={state.pauseUntil} closed={closed} />
              </div>
              <LatestClue cluesShown={state.cluesShown} closed={closed} />
            </div>
            <LineupWall bare animateIn prices={prices} selected={selected} onSelect={setSelected} plates={plates} className="mt-1 h-[18.5rem] sm:h-[28rem]" />
          </div>

          <ClueLog cluesShown={state.cluesShown} />

          <section aria-label="What the suspects said">
            <h2 className="mb-2 text-2xl">What they told the police</h2>
            <div className="grid gap-2 sm:grid-cols-2">
              {SUSPECTS.map((s, i) => (
                <SuspectPlacard key={s.id} suspect={s} selected={selected === i} onClick={() => setSelected(i)} />
              ))}
            </div>
          </section>

          <section aria-label="Odds over time">
            <h2 className="mb-2 text-2xl">Odds over time</h2>
            <PriceChart history={state.history} t={state.t} cluesShown={state.cluesShown} />
          </section>
        </div>

        <aside className="flex flex-col gap-5 lg:sticky lg:top-[4.5rem]">
          <TradeTicket state={state} dispatch={dispatch} suspect={selected} onSuspect={setSelected} blockedBy={tradeBlock} notice={notice} />
          <PositionSummary state={state} />
        </aside>
      </div>
    </div>
  );
}
