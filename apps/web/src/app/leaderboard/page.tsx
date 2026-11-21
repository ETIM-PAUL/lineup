import type { Metadata } from "next";
import { LeaderboardTable } from "@/components/LeaderboardTable";

export const metadata: Metadata = { title: "Leaderboard | Lineup" };

export default function LeaderboardPage() {
  return (
    <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
      <h1 className="mb-6 text-6xl">Leaderboard</h1>
      <LeaderboardTable />
    </main>
  );
}
