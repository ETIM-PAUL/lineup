import type { Metadata } from "next";
import { RoundScreen } from "@/components/RoundScreen";

export const metadata: Metadata = { title: "Live round | Lineup" };

export default function RoundPage() {
  return <RoundScreen />;
}
