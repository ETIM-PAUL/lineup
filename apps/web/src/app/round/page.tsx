import type { Metadata } from "next";
import { LiveRound } from "@/components/LiveRound";

export const metadata: Metadata = { title: "Live round | Lineup" };

export default function RoundPage() {
  return <LiveRound />;
}
