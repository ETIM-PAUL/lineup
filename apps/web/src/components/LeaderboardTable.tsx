"use client";

import { useState } from "react";
import { LEADERS, YOU } from "@/lib/mock-data";
import { usd } from "./tones";

type Range = "today" | "all";

const scale = (r: Range) =>
  r === "all"
    ? LEADERS
    : LEADERS.map((l) => ({ ...l, solved: Math.max(1, Math.round(l.solved / 6)), profit: Math.round(l.profit / 9 * 10) / 10 }));

/** Detective rankings with a Today / All time switch. The player's own row stays pinned below. */
export function LeaderboardTable() {
  const [range, setRange] = useState<Range>("today");
  const rows = scale(range);
  const you = range === "all" ? YOU : { ...YOU, rank: 11, solved: 2, profit: 24.1 };
  return (
    <section aria-label="Leaderboard">
      <div role="group" aria-label="Time range" className="mb-4 flex gap-2">
        {([["today", "Today"], ["all", "All time"]] as const).map(([k, label]) => (
          <button
            key={k}
            type="button"
            aria-pressed={range === k}
            onClick={() => setRange(k)}
            className={`border-2 px-4 py-2 font-display text-xl font-bold ${
              range === k ? "border-tungsten text-tungsten" : "border-line text-dim hover:text-bone"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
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
            <tr key={r.rank} className="border-b border-line/60">
              <td className={`py-3 font-display text-3xl font-bold ${r.rank === 1 ? "text-tungsten" : ""}`}>{r.rank}</td>
              <td className="py-3">{r.name}</td>
              <td className="py-3 text-right">{r.solved}</td>
              <td className="py-3 text-right">{usd(r.profit)}</td>
              <td className="hidden py-3 text-right sm:table-cell">{r.streak ? `${r.streak} in a row` : "none"}</td>
            </tr>
          ))}
          <tr className="border-y-2 border-tungsten bg-raised">
            <td className="py-3 pl-1 font-display text-3xl font-bold">{you.rank}</td>
            <td className="py-3 font-bold">{YOU.name}</td>
            <td className="py-3 text-right">{you.solved}</td>
            <td className="py-3 text-right">{usd(you.profit)}</td>
            <td className="hidden py-3 text-right sm:table-cell">{YOU.streak} in a row</td>
          </tr>
        </tbody>
      </table>
    </section>
  );
}
