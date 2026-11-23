"use client";

import { useEffect, useReducer, useState } from "react";
import { ROUND_LENGTH_SECS } from "@lineup/shared";
import { initialState, reducer } from "@/lib/mock-round";
import { ButtonLink } from "./Button";
import { RoundView } from "./RoundView";

const SPEEDS = [1, 6, 12];

/** The simulated round with bot traders, kept at /round/demo for demos without a chain. */
export function RoundScreen() {
  const [state, dispatch] = useReducer(reducer, undefined, initialState);
  const [speed, setSpeed] = useState(6);
  const closed = state.status === "closed";

  useEffect(() => {
    if (closed) return;
    const id = setInterval(() => dispatch({ type: "tick", dt: 0.25 * speed }), 250);
    return () => clearInterval(id);
  }, [speed, closed]);

  return (
    <main className="mx-auto flex max-w-6xl flex-col px-4 py-5 sm:px-6">
      <div className="order-last mt-6 flex flex-wrap items-center gap-3 bg-raised px-3 py-2 text-sm text-dim sm:order-none sm:mb-4 sm:mt-0">
        <span>
          <span className="mr-2 inline-block h-2 w-2 rounded-full bg-violet align-middle" aria-hidden="true" />A simulated round with bot traders
        </span>
        <span className="ml-auto flex items-center gap-2">
          <span id="speed-label" className="hidden sm:inline">Speed</span>
          <span role="group" aria-labelledby="speed-label" className="flex gap-1">
            {SPEEDS.map((x) => (
              <button
                key={x}
                type="button"
                aria-pressed={speed === x}
                onClick={() => setSpeed(x)}
                className={`num px-2.5 py-1 ${speed === x ? "bg-bone text-wall" : "bg-high hover:text-bone"}`}
              >
                {x}x
              </button>
            ))}
          </span>
          <button type="button" className="bg-high px-2.5 py-1 hover:text-bone disabled:opacity-40" onClick={() => dispatch({ type: "reset" })}>
            Restart
          </button>
          <button
            type="button"
            className="bg-high px-2.5 py-1 hover:text-bone disabled:opacity-40"
            disabled={closed}
            onClick={() => dispatch({ type: "tick", dt: ROUND_LENGTH_SECS })}
          >
            Skip to close
          </button>
        </span>
      </div>

      <RoundView
        state={state}
        dispatch={dispatch}
        closedNote={
          <>
            <p className="text-lg">Trading is closed. The culprit is about to be revealed.</p>
            <ButtonLink href="/round/demo/reveal">See who did it</ButtonLink>
          </>
        }
      />
    </main>
  );
}
