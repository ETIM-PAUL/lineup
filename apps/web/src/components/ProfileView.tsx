"use client";

import Link from "next/link";
import { fetchProfile, isLoss, moneyText, shortWallet, VARIANT_LABEL } from "@/lib/indexer";
import { usePolled } from "@/lib/use-polled";

const when = (t: number) => new Date(t * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC";

/** A detective's record: cases solved, profit, streaks, rank, case files and recent rounds. */
export function ProfileView({ wallet }: { wallet: string }) {
  const { data, error, loading } = usePolled(() => fetchProfile(wallet), 5_000, [wallet]);
  return (
    <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
      <p className="num text-sm text-dim">Detective</p>
      <h1 className="text-5xl sm:text-6xl">{shortWallet(wallet)}</h1>
      <p className="num mt-1 break-all text-xs text-dim">{wallet}</p>

      {error ? (
        <p role="alert" className="mt-4 border border-tape px-3 py-2 text-sm text-tape">{error}</p>
      ) : null}
      {loading && !data ? (
        <p role="status" className="mt-6 text-dim">Loading the record…</p>
      ) : !data ? (
        !error ? <p className="mt-6 border border-dashed border-line p-5 text-dim">No activity for this wallet yet. A record starts with the first round played.</p> : null
      ) : (
        <>
          <dl className="num mt-6 grid grid-cols-2 gap-px border border-line bg-line sm:grid-cols-5">
            {[
              ["Rank", data.rank ? `#${data.rank}` : "–"],
              ["Cases solved", `${data.solved} of ${data.played}`],
              ["Profit", moneyText(data.profit)],
              ["Streak", data.streak ? `${data.streak} in a row` : "none"],
              ["Best streak", String(data.bestStreak)],
            ].map(([k, v]) => (
              <div key={k} className="bg-wall p-4">
                <dt className="text-sm text-dim">{k}</dt>
                <dd className={`mt-1 font-display text-3xl font-bold ${k === "Profit" && isLoss(data.profit) ? "text-tape" : ""}`}>{v}</dd>
              </div>
            ))}
          </dl>

          <section className="mt-10" aria-labelledby="cf-h">
            <h2 id="cf-h" className="text-4xl">Case files</h2>
            {data.caseFiles.length === 0 ? (
              <p className="mt-3 text-dim">No case files yet.</p>
            ) : (
              <ul className="mt-3 flex flex-wrap gap-2">
                {data.caseFiles.map((c) => (
                  <li key={c.asset} className="border border-line bg-raised px-3 py-1 text-sm">
                    {VARIANT_LABEL[c.variant] ?? "Case file"} <span className="num text-dim">{when(c.at)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="mt-10" aria-labelledby="recent-h">
            <h2 id="recent-h" className="text-4xl">Recent rounds</h2>
            {data.recent.length === 0 ? (
              <p className="mt-3 text-dim">No claimed rounds yet.</p>
            ) : (
              <table className="num mt-3 w-full text-left text-sm">
                <thead className="text-dim">
                  <tr className="border-b border-line">
                    <th className="py-2 font-normal">Settled</th>
                    <th className="py-2 font-normal">Result</th>
                    <th className="py-2 text-right font-normal">Deposit</th>
                    <th className="py-2 text-right font-normal">Payout</th>
                    <th className="py-2 text-right font-normal">Profit</th>
                  </tr>
                </thead>
                <tbody>
                  {data.recent.map((r) => (
                    <tr key={r.round} className="border-b border-line/60">
                      <td className="py-2">{when(r.at)}</td>
                      <td className="py-2">{r.solved ? "Solved" : "Missed"}</td>
                      <td className="py-2 text-right">{moneyText(r.deposit)}</td>
                      <td className="py-2 text-right">{moneyText(r.payout)}</td>
                      <td className={`py-2 text-right ${isLoss(r.profit) ? "text-tape" : ""}`}>
                        <span aria-hidden="true">{isLoss(r.profit) ? "▼ " : "▲ "}</span>
                        {moneyText(r.profit)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </>
      )}
      <p className="mt-10 text-sm text-dim">
        <Link href="/leaderboard" className="underline underline-offset-2">Back to the leaderboard</Link>
      </p>
    </main>
  );
}
