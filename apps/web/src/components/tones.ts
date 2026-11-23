import type { MockSuspect } from "@/lib/mock-data";

export type Tone = MockSuspect["tone"];

/**
 * Suspect colours. Amber is not one of them: amber means "do this" (the main action), red means loss.
 * Full class names so Tailwind can see them. Colour is never the only signal: letters A-D always show.
 */
export const TONE: Record<Tone, { text: string; border: string; bg: string; hex: string; glow: string }> = {
  ice: { text: "text-ice", border: "border-ice", bg: "bg-ice", hex: "#7db4e8", glow: "rgba(125,180,232,0.30)" },
  violet: { text: "text-violet", border: "border-violet", bg: "bg-violet", hex: "#b195e8", glow: "rgba(177,149,232,0.30)" },
  mint: { text: "text-mint", border: "border-mint", bg: "bg-mint", hex: "#7fd6b0", glow: "rgba(127,214,176,0.28)" },
  rose: { text: "text-rose", border: "border-rose", bg: "bg-rose", hex: "#f0909f", glow: "rgba(240,144,159,0.30)" },
};

export const pct = (p: number) => `${Math.round(p * 100)}%`;
export const usd = (n: number) => `${n < 0 ? "-" : ""}$${Math.abs(n).toFixed(2)}`;
export const mmss = (secs: number) => {
  const s = Math.max(0, Math.ceil(secs));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};
