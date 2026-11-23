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
      <p className="border border-line bg-raised px-4 py-3 text-sm" role="status">
        You are in the round with <span className="num text-bone">{usd(live.position?.cash ?? 0)}</span> of cash.{" "}
        <span className="text-dim">{live.hasSession ? "One-tap trading is on." : "Your wallet will ask you to approve each trade."}</span>
      </p>
    );
  }
  if (!open) {
    return <p className="border border-dashed border-line px-4 py-3 text-sm text-dim">This round is no longer taking players.</p>;
  }

  const valid = Number.isFinite(deposit) && deposit >= live.limits.minDeposit && deposit <= live.limits.maxDeposit;
  return (
    <section aria-label="Join the round" className="border-2 border-tungsten bg-raised p-4">
      <h2 className="text-3xl">{live.place === "base" ? "Finish joining" : "Join the round"}</h2>
      {live.place === "base" ? (
        <p className="mt-2 text-sm text-dim">Your deposit of {usd(live.position?.cash ?? 0)} is in. One more approval moves it to the fast lane so you can trade.</p>
      ) : (
        <>
          <p className="mt-2 text-sm text-dim">One deposit per round. Devnet funds only. Nothing here is real money. Positions are public while a round is live, so other players can see what you hold.</p>
          <div className="mt-3 flex items-end gap-2">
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
                className="num mt-1 block w-28 border-2 border-line bg-wall px-3 py-2 text-lg"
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
          {!valid ? (
            <p className="mt-2 text-sm text-tape" role="alert">
              Deposit between {usd(live.limits.minDeposit)} and {usd(live.limits.maxDeposit)}.
            </p>
          ) : null}
        </>
      )}
      <Button className="mt-3 w-full" disabled={busyStep || (live.place === "none" && !valid)} onClick={() => join(deposit)}>
        {busyStep ? live.step : live.place === "base" ? "Move my position and start trading" : `Join with ${usd(valid ? deposit : 0)}`}
      </Button>
      <p className="mt-2 min-h-5 text-sm text-dim" role="status">
        {faucet ?? live.notice ?? ""}
      </p>
    </section>
  );
}
