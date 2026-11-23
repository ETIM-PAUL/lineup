import type { Metadata } from "next";
import { LiveReveal } from "@/components/LiveReveal";

export const metadata: Metadata = { title: "The reveal | Lineup" };

export default function RevealPage() {
  return <LiveReveal />;
}
