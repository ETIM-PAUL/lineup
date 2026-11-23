import type { Metadata } from "next";
import { RoundScreen } from "@/components/RoundScreen";

export const metadata: Metadata = { title: "Simulated round | Lineup" };

export default function DemoRoundPage() {
  return <RoundScreen />;
}
