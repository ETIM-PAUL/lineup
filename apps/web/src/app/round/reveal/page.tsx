import type { Metadata } from "next";
import { RevealStage } from "@/components/RevealStage";

export const metadata: Metadata = { title: "The reveal | Lineup" };

export default function RevealPage() {
  return <RevealStage />;
}
