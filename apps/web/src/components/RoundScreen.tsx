"use client";

import { useEffect, useReducer, useState } from "react";
import { ROUND_LENGTH_SECS } from "@lineup/shared";
import { CASE_INFO, SUSPECTS } from "@/lib/mock-data";
import { currentPrices, initialState, reducer } from "@/lib/mock-round";
import { ButtonLink } from "./Button";
import { ClueFeed } from "./ClueFeed";
import { EvidenceTape } from "./EvidenceTape";
import { LineupWall } from "./LineupWall";
import { PositionSummary } from "./PositionSummary";
import { PriceChart } from "./PriceChart";
import { PriceTicker } from "./PriceTicker";
import { SuspectPlacard } from "./SuspectPlacard";
import { TradeTicket } from "./TradeTicket";

const SPEEDS = [1, 6, 12];

/** The live round screen, running on simulated bots. Phase 13 swaps the reducer for the Ephemeral Rollup. */
export function RoundScreen() {
  const [state, dispatch] = useReducer(reducer, undefined, initialState);
  const [speed, setSpeed] = useState(6);
  const [selected, setSelected] = useState(0);
  const closed = state.status === "closed";

  useEffect(() => {
    if (closed) return;
    const id = setInterval(() => dispatch({ type: "tick", dt: 0.25 * speed }), 250);
    return () => clearInterval(id);
  }, [speed, closed]);

  const prices = currentPrices(state);
  const then = [...state.history].reverse().find((h) => h.t <= state.t - 30)?.p ?? state.history[0]?.p ?? prices;

  return (
    <main className="mx-auto max-w-6xl px-4 py-5 sm:px-6">
      <div className="mb-4 flex flex-wrap items-center gap-3 border border-dashed border-line px-3 py-2 text-sm text-dim">
        <span>Prototype: a simulated round with bot traders.</span>
        <span className="ml-auto flex items-center gap-2">
          <span id="speed-label">Speed</span>
          <span role="group" aria-labelledby="speed-label" className="flex gap-1">
            {SPEEDS.map((x) => (
              <button
                key={x}
                type="button"
                aria-pressed={speed === x}
                onClick={() => setSpeed(x)}
                className={`num border px-2 py-0.5 ${speed === x ? "border-bone text-bone" : "border-line hover:text-bone"}`}
              >
                {x}x
              </button>
            ))}
          </span>
          <button type="button" className="border border-line px-2 py-0.5 hover:text-bone" onClick={() => dispatch({ type: "reset" })}>
            Restart
          </button>
          <button
            type="button"
            className="border border-line px-2 py-0.5 hover:text-bone"
            disabled={closed}
            onClick={() => dispatch({ type: "tick", dt: ROUND_LENGTH_SECS })}
          >
            Skip to close
          </button>
        </span>
      </div>

      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-5xl sm:text-6xl">{CASE_INFO.title}</h1>
        <p className="text-sm text-dim">{CASE_INFO.setting}</p>
      </div>

      <EvidenceTape t={state.t} cluesShown={state.cluesShown} pauseUntil={state.pauseUntil} closed={closed} />

      {closed ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-2 border-tungsten bg-raised p-4">
          <p className="text-lg">Trading is closed. The culprit is about to be revealed.</p>
          <ButtonLink href="/round/reveal">See who did it</ButtonLink>
        </div>
      ) : null}

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="min-w-0 space-y-4 lg:col-start-1">
          <PriceTicker history={state.history} t={state.t} />
          <LineupWall prices={prices} selected={selected} onSelect={setSelected} animateIn />
        </div>

        <div className="min-w-0 space-y-6 lg:col-start-2 lg:row-span-3 lg:row-start-1 lg:sticky lg:top-4 lg:self-start">
          <TradeTicket state={state} dispatch={dispatch} suspect={selected} onSuspect={setSelected} />
          <ClueFeed cluesShown={state.cluesShown} t={state.t} />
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
    </main>
  );
}
