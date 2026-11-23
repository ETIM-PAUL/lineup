"use client";

import { useState } from "react";
import { FEE_BPS, LMSR_B_USDC, MAX_TRADE_SHARES, MIN_TRADE_SHARES, quoteBuy, quoteSell } from "@lineup/shared";
import { useCase } from "@/lib/case-context";
import { currentPrices, tradeBlockReason, type Action, type RoundState } from "@/lib/mock-round";
import { Button } from "./Button";
import { TONE, pct, usd } from "./tones";
import { useWallet } from "./WalletProvider";

const QUICK = [5, 10, 25, 100];

/** Buy or sell shares with a live cost preview, the fee, and the slippage guard. */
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
  else if (side === "sell" && held < shares) problem = held ? `You hold ${held} shares of ${s.name.split(" ")[0]}.` : `You hold no shares of ${s.name.split(" ")[0]}.`;
  else if (poor) problem = "Not enough cash for that many shares.";

  return (
    <section aria-label="Trade" className="border border-line bg-raised p-4">
      <h2 className="text-3xl">Trade</h2>

      <fieldset className="mt-3">
        <legend className="mb-1 text-sm text-dim">Suspect</legend>
        <div className="grid grid-cols-4 gap-2">
          {SUSPECTS.map((x, i) => (
            <button
              key={x.id}
              type="button"
              aria-pressed={suspect === i}
              aria-label={`${x.letter}, ${x.name}`}
              onClick={() => onSuspect(i)}
              className={`border-2 py-2 font-display text-2xl font-bold ${
                suspect === i ? `${TONE[x.tone].border} ${TONE[x.tone].text}` : "border-line text-dim hover:text-bone"
              }`}
            >
              {x.letter}
            </button>
          ))}
        </div>
        <p className="mt-1 text-sm">
          <span className={`font-bold ${tone.text}`}>{s.name}</span>{" "}
          <span className="num text-dim">at {pct(prices[suspect] ?? 0)}</span>
        </p>
      </fieldset>

      <fieldset className="mt-3">
        <legend className="sr-only">Buy or sell</legend>
        <div className="grid grid-cols-2 gap-2">
          {(["buy", "sell"] as const).map((x) => (
            <button
              key={x}
              type="button"
              aria-pressed={side === x}
              onClick={() => setSide(x)}
              className={`border-2 py-2 font-display text-xl font-bold ${
                side === x ? "border-bone text-bone" : "border-line text-dim hover:text-bone"
              }`}
            >
              {x === "buy" ? "Buy" : "Sell"}
            </button>
          ))}
        </div>
      </fieldset>

      <div className="mt-3">
        <label htmlFor="shares" className="text-sm text-dim">
          Shares
        </label>
        <div className="mt-1 flex gap-2">
          <input
            id="shares"
            type="number"
            inputMode="numeric"
            min={MIN_TRADE_SHARES}
            max={MAX_TRADE_SHARES}
            value={Number.isFinite(shares) ? shares : ""}
            onChange={(e) => setShares(e.target.value === "" ? NaN : Math.floor(Number(e.target.value)))}
            className="num w-24 border-2 border-line bg-wall px-3 py-2 text-lg"
          />
          <div className="flex flex-1 gap-1">
            {QUICK.map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => setShares(n)}
                className="num flex-1 border border-line text-sm hover:border-bone"
              >
                {n}
              </button>
            ))}
          </div>
        </div>
      </div>

      <dl className="num mt-4 space-y-1 text-sm">
        <div className="flex justify-between">
          <dt className="text-dim">{side === "buy" ? "Cost" : "Return"}</dt>
          <dd>{qt ? usd(qt.amount) : "–"}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-dim">Fee ({FEE_BPS / 100}%)</dt>
          <dd>{qt ? usd(qt.fee) : "–"}</dd>
        </div>
        <div className="flex justify-between border-t border-line pt-1 text-base font-bold">
          <dt>{side === "buy" ? "You pay" : "You receive"}</dt>
          <dd>{qt ? usd(qt.total) : "–"}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-dim">{side === "buy" ? "Max cost (1% slippage)" : "Min return (1% slippage)"}</dt>
          <dd>{qt ? usd(qt.total * (side === "buy" ? 1.01 : 0.99)) : "–"}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-dim">{s.name.split(" ")[0]}&apos;s odds</dt>
          <dd>{qt ? `${pct(prices[suspect] ?? 0)} to ${pct(qt.pricesAfter[suspect] ?? 0)}` : "–"}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-dim">Cash available</dt>
          <dd>{usd(state.pos.cash)}</dd>
        </div>
      </dl>

      <div className="mt-4">
        {connected ? (
          <Button
            className="w-full"
            disabled={!qt || poor || block !== null || blockedBy !== null}
            onClick={() => dispatch({ type: "trade", side, suspect, shares })}
          >
            {side === "buy" ? "Buy" : "Sell"} {valid ? shares : "…"} share{shares === 1 ? "" : "s"} of {s.name.split(" ")[0]}
          </Button>
        ) : (
          <Button className="w-full" onClick={connect}>
            Connect wallet to trade
          </Button>
        )}
        <p className="mt-2 min-h-5 text-sm text-tape" role="status">
          {connected ? (blockedBy ?? block ?? notice ?? state.notice ?? problem ?? "") : ""}
        </p>
      </div>
    </section>
  );
}
