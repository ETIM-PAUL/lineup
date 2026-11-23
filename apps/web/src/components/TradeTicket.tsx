"use client";

import { useState } from "react";
import { FEE_BPS, LMSR_B_USDC, MAX_TRADE_SHARES, MIN_TRADE_SHARES, quoteBuy, quoteSell } from "@lineup/shared";
import { useCase } from "@/lib/case-context";
import { currentPrices, tradeBlockReason, type Action, type RoundState } from "@/lib/mock-round";
import { Button } from "./Button";
import { TONE, pct, usd } from "./tones";
import { useWallet } from "./WalletProvider";

const QUICK = [5, 10, 25, 100];

/**
 * Buy or sell shares. On a phone this is a dock above the tab bar, so the figures stay in view and a trade is two taps:
 * the suspect is already picked from the wall, so the player chooses a size and presses the button.
 * On a wide screen it is a panel beside the wall, with the full price breakdown.
 */
export function TradeTicket({
  state,
  dispatch,
  suspect,
  onSuspect,
  blockedBy = null,
  notice = null,
}: {
  state: RoundState;
  dispatch: (a: Action) => void;
  suspect: number;
  onSuspect: (i: number) => void;
  /** Why trading is unavailable to this player (live round: not joined yet). */
  blockedBy?: string | null;
  /** The latest result of a trade attempt, shown under the button. */
  notice?: string | null;
}) {
  const { suspects: SUSPECTS } = useCase();
  const { connected, connect } = useWallet();
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [shares, setShares] = useState(10);

  const s = SUSPECTS[suspect]!;
  const first = s.name.split(" ")[0];
  const tone = TONE[s.tone];
  const valid = Number.isInteger(shares) && shares >= MIN_TRADE_SHARES && shares <= MAX_TRADE_SHARES;
  const held = state.pos.shares[suspect] ?? 0;
  const qt = valid
    ? side === "buy"
      ? quoteBuy(state.q, LMSR_B_USDC, suspect, shares, FEE_BPS)
      : held >= shares
        ? quoteSell(state.q, LMSR_B_USDC, suspect, shares, FEE_BPS)
        : null
    : null;
  const block = tradeBlockReason(state);
  const poor = side === "buy" && qt !== null && qt.total > state.pos.cash;
  const prices = currentPrices(state);

  let problem: string | null = null;
  if (!valid) problem = `Enter ${MIN_TRADE_SHARES} to ${MAX_TRADE_SHARES} shares.`;
  else if (side === "sell" && held < shares) problem = held ? `You hold ${held} shares of ${first}.` : `You hold no shares of ${first}.`;
  else if (poor) problem = "Not enough cash for that many shares.";
  const message = connected ? (blockedBy ?? block ?? notice ?? state.notice ?? problem ?? "") : "";

  return (
    <section
      aria-label="Trade"
      className="surface fixed inset-x-0 bottom-[var(--tab-h)] z-30 px-3 pb-3 pt-2.5 shadow-[0_-14px_32px_rgba(0,0,0,0.5)] md:bottom-0 lg:static lg:p-5 lg:shadow-none"
    >
      <div className="mx-auto max-w-xl lg:max-w-none">
        <h2 className="mb-3 hidden text-3xl lg:block">Trade</h2>

        <fieldset>
          <legend className="sr-only">Suspect</legend>
          <div className="grid grid-cols-4 gap-1.5">
            {SUSPECTS.map((x, i) => {
              const on = suspect === i;
              const t = TONE[x.tone];
              return (
                <button
                  key={x.id}
                  type="button"
                  aria-pressed={on}
                  aria-label={`${x.letter}, ${x.name}, ${pct(prices[i] ?? 0)}`}
                  onClick={() => onSuspect(i)}
                  className={`flex items-center justify-center gap-1.5 border-b-[3px] px-1 py-2 transition-colors lg:flex-col lg:gap-0.5 lg:py-1.5 ${
                    on ? `${t.border} bg-high` : "border-transparent bg-wall/60 hover:bg-high"
                  }`}
                >
                  <span className="flex items-center gap-1.5">
                    <span className={`flex h-5 w-5 items-center justify-center font-display text-base font-extrabold leading-none text-wall ${t.bg}`} aria-hidden="true">
                      {x.letter}
                    </span>
                    <span className="hidden max-w-16 truncate text-sm font-semibold sm:inline lg:max-w-20">{x.name.split(" ")[0]}</span>
                  </span>
                  <span className={`num font-display text-xl font-bold leading-none ${on ? t.text : "text-dim"}`}>{pct(prices[i] ?? 0)}</span>
                </button>
              );
            })}
          </div>
        </fieldset>

        <div className="mt-2.5 flex flex-wrap items-center gap-2 lg:mt-4">
          <fieldset>
            <legend className="sr-only">Buy or sell</legend>
            <div className="inline-flex bg-wall/70 p-0.5">
              {(["buy", "sell"] as const).map((x) => (
                <button
                  key={x}
                  type="button"
                  aria-pressed={side === x}
                  onClick={() => setSide(x)}
                  className={`px-4 py-1.5 font-display text-lg font-bold leading-none transition-colors ${
                    side === x ? "bg-bone text-wall" : "text-dim hover:text-bone"
                  }`}
                >
                  {x === "buy" ? "Buy" : "Sell"}
                </button>
              ))}
            </div>
          </fieldset>
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <label htmlFor="shares" className="sr-only">
              Shares
            </label>
            <input
              id="shares"
              type="number"
              inputMode="numeric"
              min={MIN_TRADE_SHARES}
              max={MAX_TRADE_SHARES}
              value={Number.isFinite(shares) ? shares : ""}
              onChange={(e) => setShares(e.target.value === "" ? NaN : Math.floor(Number(e.target.value)))}
              className="num w-16 bg-wall/70 px-2 py-1.5 text-center text-base font-semibold"
              aria-describedby="shares-hint"
            />
            {QUICK.map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setShares(n)}
                aria-pressed={shares === n}
                className={`num min-w-0 flex-1 py-1.5 text-sm transition-colors ${shares === n ? "bg-high text-bone" : "bg-wall/50 text-dim hover:text-bone"}`}
              >
                {n}
              </button>
            ))}
          </div>
          <span id="shares-hint" className="sr-only">
            shares, each pays one dollar if {first} is guilty
          </span>
        </div>

        <div className="mt-3 flex items-center gap-3 lg:mt-5 lg:block">
          <div className="shrink-0 lg:flex lg:items-end lg:justify-between">
            <p className="text-xs text-dim lg:text-sm">{side === "buy" ? "You pay" : "You receive"}</p>
            <p className={`num font-display text-3xl font-bold leading-none lg:text-5xl ${qt ? "text-bone" : "text-dim"}`}>{qt ? usd(qt.total) : "–"}</p>
          </div>
          <p className="num hidden text-sm text-dim lg:mt-1 lg:block">
            {qt ? (
              <>
                {first}&apos;s odds {pct(prices[suspect] ?? 0)} to <span className={tone.text}>{pct(qt.pricesAfter[suspect] ?? 0)}</span> · fee {usd(qt.fee)}
              </>
            ) : (
              "Pick a size to see the price."
            )}
          </p>
          <div className="min-w-0 flex-1 lg:mt-4">
            {connected ? (
              <Button
                className="w-full !px-3"
                disabled={!qt || poor || block !== null || blockedBy !== null}
                onClick={() => dispatch({ type: "trade", side, suspect, shares })}
              >
                <span className="lg:hidden">
                  {side === "buy" ? "Buy" : "Sell"} {valid ? shares : "…"} of {first}
                </span>
                <span className="hidden lg:inline">
                  {side === "buy" ? "Buy" : "Sell"} {valid ? shares : "…"} share{shares === 1 ? "" : "s"} of {first}
                </span>
              </Button>
            ) : (
              <Button className="w-full !px-3" onClick={connect}>
                Connect wallet to trade
              </Button>
            )}
          </div>
        </div>

        <p className="mt-1.5 text-sm text-tape empty:hidden lg:min-h-5" role="status">
          {message}
        </p>

        <details className="mt-1 hidden text-sm lg:block">
          <summary className="cursor-pointer text-dim hover:text-bone">Price breakdown</summary>
          <dl className="num mt-2 space-y-1">
            <div className="flex justify-between">
              <dt className="text-dim">{side === "buy" ? "Cost" : "Return"}</dt>
              <dd>{qt ? usd(qt.amount) : "–"}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-dim">Fee ({FEE_BPS / 100}%)</dt>
              <dd>{qt ? usd(qt.fee) : "–"}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-dim">{side === "buy" ? "Most you will pay (1% slippage)" : "Least you will get (1% slippage)"}</dt>
              <dd>{qt ? usd(qt.total * (side === "buy" ? 1.01 : 0.99)) : "–"}</dd>
            </div>
            <div className="flex justify-between border-t border-line pt-1">
              <dt className="text-dim">Cash available</dt>
              <dd>{usd(state.pos.cash)}</dd>
            </div>
          </dl>
        </details>
      </div>
    </section>
  );
}
