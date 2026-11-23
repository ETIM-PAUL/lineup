"use client";

import Link from "next/link";
import { useState } from "react";
import { fetchLeaderboard, fetchProfile, isLoss, moneyText, shortWallet } from "@/lib/indexer";
import { usePolled } from "@/lib/use-polled";
import { useWallet } from "./WalletProvider";

type Range = "daily" | "all";
const REFRESH_MS = 3_000;

/** Detective rankings from the indexer, refreshed every few seconds. The player's own row is pinned below. */
export function LeaderboardTable() {
  const [range, setRange] = useState<Range>("daily");
  const { publicKey } = useWallet();
  const me = publicKey?.toBase58() ?? null;
  const board = usePolled(() => fetchLeaderboard(range), REFRESH_MS, [range]);
  const mine = usePolled(() => (me ? fetchProfile(me) : Promise.resolve(null)), 10_000, [me]);

  const rows = board.data?.rows ?? [];
  const inTable = me !== null && rows.some((r) => r.wallet === me);

  return (
    <section aria-label="Leaderboard">
      <div role="group" aria-label="Time range" className="mb-4 flex gap-2">
        {([["daily", "Today"], ["all", "All time"]] as const).map(([k, label]) => (
          <button
            key={k}
            type="button"
            aria-pressed={range === k}
            onClick={() => setRange(k)}
            className={`border-2 px-4 py-2 font-display text-xl font-bold ${range === k ? "border-tungsten text-tungsten" : "border-line text-dim hover:text-bone"}`}
          >
            {label}
          </button>
        ))}
      </div>

      {board.error ? (
        <p role="alert" className="mb-3 border border-tape px-3 py-2 text-sm text-tape">
          {board.error} {board.data ? "Showing the last numbers we had." : ""}
        </p>
      ) : null}

      {board.loading && !board.data ? (
        <p role="status" className="text-dim">Loading the rankings…</p>
      ) : rows.length === 0 ? (
        <p className="border border-dashed border-line p-5 text-dim">
          {range === "daily" ? "No one has claimed a payout today yet. Rankings appear the moment the first round settles." : "No settled rounds yet."}
        </p>
      ) : (
        <table className="num w-full text-left">
          <caption className="sr-only">Top detectives by profit</caption>
          <thead className="text-sm text-dim">
            <tr className="border-b border-line">
              <th scope="col" className="w-14 py-2 font-normal">Rank</th>
              <th scope="col" className="py-2 font-normal">Detective</th>
              <th scope="col" className="py-2 text-right font-normal">Cases solved</th>
              <th scope="col" className="py-2 text-right font-normal">Profit</th>
              <th scope="col" className="hidden py-2 text-right font-normal sm:table-cell">Streak</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.wallet} className={`border-b border-line/60 ${r.wallet === me ? "bg-raised" : ""}`}>
                <td className={`py-3 font-display text-3xl font-bold ${r.rank === 1 ? "text-tungsten" : ""}`}>{r.rank}</td>
                <td className="py-3">
                  <Link href={`/profile/${r.wallet}`} className="underline-offset-2 hover:underline">
                    {shortWallet(r.wallet)}
                  </Link>
                  {r.wallet === me ? <span className="ml-2 text-xs text-tungsten">you</span> : null}
                </td>
                <td className="py-3 text-right">{r.solved}</td>
                <td className={`py-3 text-right ${isLoss(r.profit) ? "text-tape" : ""}`}>
                  <span aria-hidden="true">{isLoss(r.profit) ? "▼ " : "▲ "}</span>
                  {moneyText(r.profit)}
                  <span className="sr-only">{isLoss(r.profit) ? " loss" : " profit"}</span>
                </td>
                <td className="hidden py-3 text-right sm:table-cell">{r.streak ? `${r.streak} in a row` : "none"}</td>
              </tr>
            ))}
            {me && !inTable && mine.data ? (
              <tr className="border-y-2 border-tungsten bg-raised">
                <td className="py-3 pl-1 font-display text-3xl font-bold">{mine.data.rank ?? "–"}</td>
                <td className="py-3 font-bold">
                  <Link href={`/profile/${me}`} className="underline-offset-2 hover:underline">You ({shortWallet(me)})</Link>
                </td>
                <td className="py-3 text-right">{mine.data.solved}</td>
                <td className="py-3 text-right">{moneyText(mine.data.profit)}</td>
                <td className="hidden py-3 text-right sm:table-cell">{mine.data.streak ? `${mine.data.streak} in a row` : "none"}</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      )}
      <p className="mt-3 text-sm text-dim">Profit counts once a player claims. Rankings refresh every few seconds.</p>
    </section>
  );
}
