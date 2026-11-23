"use client";

import { useCaseFiles } from "@/lib/live/use-case-files";
import { Button } from "./Button";
import { CaseFolder } from "./CaseFolder";
import { useWallet } from "./WalletProvider";

const LABEL = { plain: "Plain file", earlyRead: "Early read", closeCall: "Close call" } as const;
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

const VARIANTS = [
  { name: "Early read", rule: "You first bought the culprit before the third clue (under a minute in) and paid under 35 cents a share." },
  { name: "Close call", rule: "You first bought the culprit in the last minute of the round." },
  { name: "Plain file", rule: "You held the culprit at close. Every winner gets at least this." },
];

/** The player's case files, read from the program's markers. Rarities are the rules the program applies. */
export function LiveCollection() {
  const w = useWallet();
  const { files, error } = useCaseFiles(w.publicKey);
  return (
    <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <h1 className="text-6xl">Case files</h1>
      <p className="mt-3 max-w-prose">
        Each case you solve becomes a collectible that records the case, your entry price and your profit. The earlier and cheaper your read,
        the rarer the file.
      </p>

      {!w.connected ? (
        <div className="surface mt-8 p-5">
          <p className="text-dim">Connect your wallet to see your case files.</p>
          <Button className="mt-3" onClick={w.connect}>Connect wallet</Button>
        </div>
      ) : error ? (
        <p role="alert" className="mt-8 text-tape">{error}</p>
      ) : files === null ? (
        <p role="status" className="mt-8 text-dim">Loading your case files…</p>
      ) : files.length === 0 ? (
        <p className="surface mt-8 p-5 text-dim">
          No case files yet. Hold the culprit at close, then claim: your first case file is minted in the same step.
        </p>
      ) : (
        <ul className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {files.map((f) => (
            <li key={f.asset}>
              <CaseFolder
                id={`Round ${f.round.slice(0, 4)}…`}
                title={`Case file`}
                variant={LABEL[f.variant]}
                owned
                entry={`Entered at ${Math.round(f.entryPrice * 100)} cents, ${mmss(f.firstBuyT)} into the round`}
                profit={f.profit}
              />
            </li>
          ))}
        </ul>
      )}

      <section className="mt-14" aria-labelledby="variants-h">
        <h2 id="variants-h" className="text-4xl">Three kinds of case file</h2>
        <ul className="mt-6 grid gap-6 sm:grid-cols-3">
          {VARIANTS.map((v, i) => (
            <li key={v.name} className="relative mt-3 bg-paper p-5 pt-6 text-paper-ink">
              <span className="absolute -top-3 left-4 bg-paper px-3 py-0.5 text-xs font-medium">Case file</span>
              <h3 className="text-4xl">{v.name}</h3>
              <p className={`mt-2 inline-block -rotate-2 border-2 px-2 py-0.5 font-display text-lg font-bold ${i === 0 ? "border-[#9a5b00] text-[#9a5b00]" : "border-paper-ink/50 text-paper-ink/60"}`}>
                {i === 0 ? "Rarest" : i === 1 ? "Rare" : "Common"}
              </p>
              <p className="mt-3 text-sm">{v.rule}</p>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
