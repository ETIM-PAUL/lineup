import type { Metadata } from "next";
import { LiveCollection } from "@/components/LiveCollection";

export const metadata: Metadata = { title: "Case files | Lineup" };

export default function CollectionPage() {
  return <LiveCollection />;
}
