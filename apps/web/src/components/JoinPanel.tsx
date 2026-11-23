"use client";

import { useState } from "react";
import { requestTestUsdc } from "@/lib/live/faucet";
import type { Live } from "@/lib/live/use-live-round";
import { Button } from "./Button";
import { usd } from "./tones";
import { useWallet } from "./WalletProvider";

/** The steps between "I connected" and "I can trade": get test USDC, deposit, move the position to the rollup. */
export function JoinPanel({ live, join }: { live: Pick<Live, "place" | "position" | "round" | "step" | "notice" | "limits" | "hasSession">; join: (deposit: number) => void }) {
  const { connected, publicKey } = useWallet();
  const [deposit, setDeposit] = useState(() => Math.min(50, live.limits.maxDeposit));
  const [faucet, setFaucet] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (!connected || !publicKey) return null;
  const open = live.round && (live.round.state === "scheduled" || live.round.state === "open");
  const busyStep = live.step !== null;

  if (live.place === "rollup") {
    return (
      <p className="flex items-center gap-2 text-sm" role="status">
        <span className="h-2 w-2 shrink-0 rounded-full bg-mint" aria-hidden="true" />
        <span>
          You are in with <span className="num font-semibold">{usd(live.position?.cash ?? 0)}</span> of cash.{" "}
          <span className="text-dim">{live.hasSession ? "One-tap trading is on." : "Your wallet will ask you to approve each trade."}</span>
        </span>
      </p>
    );
  }
  if (!open) {
    return <p className="text-sm text-dim">This round is no longer taking players.</p>;
  }

  const valid = Number.isFinite(deposit) && deposit >= live.limits.minDeposit && deposit <= live.limits.maxDeposit;
  const finishing = live.place === "base";
  return (
    <section aria-label="Join the round" className="surface border-l-4 border-tungsten p-4 sm:p-5">
      <div className="flex flex-wrap items-end gap-x-8 gap-y-4">
        <div className="min-w-0 flex-1 basis-64">
          <h2 className="text-3xl">{finishing ? "One more approval" : "Join the round"}</h2>
          <p className="mt-1.5 max-w-md text-sm text-dim">
            {finishing
              ? `Your deposit of ${usd(live.position?.cash ?? 0)} is in. One more approval moves it to the fast lane so you can trade.`
              : "One deposit per round. Devnet funds only, nothing here is real money. Positions are public while a round is live, so other players can see what you hold."}
          </p>
        </div>
        {!finishing ? (
          <div className="flex items-end gap-2">
            <div>
              <label htmlFor="deposit" className="text-sm text-dim">
                Deposit (USDC)
              </label>
              <input
                id="deposit"
                type="number"
                inputMode="decimal"
                min={live.limits.minDeposit}
                max={live.limits.maxDeposit}
                value={Number.isFinite(deposit) ? deposit : ""}
                onChange={(e) => setDeposit(e.target.value === "" ? NaN : Number(e.target.value))}
                className="num mt-1 block w-28 bg-wall/70 px-3 py-2 text-lg font-semibold"
              />
            </div>
            <Button
              variant="quiet"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                setFaucet(null);
                const err = await requestTestUsdc(publicKey.toBase58());
                setFaucet(err ?? "Test USDC sent. It can take a few seconds to arrive.");
                setBusy(false);
              }}
            >
              Get test USDC
            </Button>
          </div>
        ) : null}
        <Button className="w-full sm:w-auto" disabled={busyStep || (live.place === "none" && !valid)} onClick={() => join(deposit)}>
          {busyStep ? live.step : finishing ? "Move my position and start trading" : `Join with ${usd(valid ? deposit : 0)}`}
        </Button>
      </div>
      {!valid && !finishing ? (
        <p className="mt-2 text-sm text-tape" role="alert">
          Deposit between {usd(live.limits.minDeposit)} and {usd(live.limits.maxDeposit)}.
        </p>
      ) : null}
      <p className="mt-2 min-h-5 text-sm text-dim empty:hidden" role="status">
        {faucet ?? live.notice ?? ""}
      </p>
    </section>
  );
}
