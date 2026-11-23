import { LMSR_B_USDC } from "@lineup/shared";
import type { RoundState } from "../mock-round";
import type { LiveMarket, LivePosition } from "./decode";

export const IDENTITY_ORDER = [0, 1, 2, 3];

/** Reorders per-suspect data into display order: slot `i` shows suspect `order[i]`. */
export const toDisplay = <T,>(byId: readonly T[], order: readonly number[]): T[] => order.map((id) => byId[id]!);
/** The suspect id a display slot stands for. This is what goes into a transaction. */
export const slotToId = (slot: number, order: readonly number[]): number => {
  const id = order[slot];
  if (id === undefined) throw new Error(`no suspect in slot ${slot}`);
  return id;
};

export type History = RoundState["history"];

/** Adds a point when the odds moved (or a clue landed), keeps the last 240. */
export function appendHistory(h: History, t: number, p: number[]): History {
  const last = h[h.length - 1];
  if (last && last.p.every((x, i) => Math.abs(x - p[i]!) < 1e-9)) return h;
  return [...h, { t, p }].slice(-240);
}

const NO_POSITION: LivePosition = { owner: "", cash: 0, shares: [0, 0, 0, 0], cost: [0, 0, 0, 0], firstBuyT: [null, null, null, null], trades: 0 };

/**
 * The live round in the shape the screen already draws. Everything per-suspect is put in display order, so the
 * components never need to know about the shuffle.
 *
 * `t` is seconds since the round start and can be negative before it. `cluesShown` counts released clues.
 */
export function toRoundState(m: LiveMarket, p: LivePosition | null, now: number, order: readonly number[], history: History): RoundState {
  const t = now - m.startTs;
  const pos = p ?? NO_POSITION;
  const closed = !m.trading || now >= m.endTs;
  return {
    t,
    q: toDisplay(m.q, order),
    cluesShown: m.nextClue,
    pauseUntil: Math.max(0, m.pauseUntil - m.startTs),
    status: closed ? "closed" : "live",
    history,
    pos: {
      cash: pos.cash,
      shares: toDisplay(pos.shares, order),
      cost: toDisplay(pos.cost, order),
      firstBuyT: toDisplay(pos.firstBuyT, order),
    },
    rng: 0,
    nextBotAt: 0,
    notice: null,
  };
}

export const liquidity = (m: LiveMarket | null) => m?.bUsdc ?? LMSR_B_USDC;

/** Slippage cap for a buy, or floor for a sell, in base units. The ticket shows 1%. */
export const withSlippage = (total: number, side: "buy" | "sell", bps = 100) =>
  side === "buy" ? Math.ceil(total * 1_000_000 * (1 + bps / 10_000)) : Math.floor(total * 1_000_000 * (1 - bps / 10_000));
