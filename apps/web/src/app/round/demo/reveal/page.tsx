import type { Metadata } from "next";
import { RevealStage } from "@/components/RevealStage";

export const metadata: Metadata = { title: "Simulated reveal | Lineup" };

export default function DemoRevealPage() {
  return <RevealStage />;
}
