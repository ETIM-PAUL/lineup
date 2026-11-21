import type { MockSuspect } from "@/lib/mock-data";

export type Tone = MockSuspect["tone"];

/** Full class names so Tailwind can see them. Colour is never the only signal: letters A-D always show. */
export const TONE: Record<Tone, { text: string; border: string; bg: string; hex: string }> = {
  tungsten: { text: "text-tungsten", border: "border-tungsten", bg: "bg-tungsten", hex: "#f4b73f" },
  ice: { text: "text-ice", border: "border-ice", bg: "bg-ice", hex: "#7db4e8" },
  violet: { text: "text-violet", border: "border-violet", bg: "bg-violet", hex: "#b195e8" },
  mint: { text: "text-mint", border: "border-mint", bg: "bg-mint", hex: "#7fd6b0" },
};

export const pct = (p: number) => `${Math.round(p * 100)}%`;
export const usd = (n: number) => `${n < 0 ? "-" : ""}$${Math.abs(n).toFixed(2)}`;
export const mmss = (secs: number) => {
  const s = Math.max(0, Math.ceil(secs));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
