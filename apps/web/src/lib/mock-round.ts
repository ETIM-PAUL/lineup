/**
 * Simulated live round for the wireframes. Pure reducer, deterministic (seeded bots).
 * Uses the float LMSR from @lineup/shared; the real round runs onchain (phases 7 and 9).
 */
import {
  CLUE_COUNT,
  CLUE_INTERVAL_SECS,
  CLUE_PAUSE_SECS,
  FEE_BPS,
  LMSR_B_USDC,
  MAX_TRADE_SHARES,
  MIN_TRADE_SHARES,
  NUM_SUSPECTS,
  ROUND_LENGTH_SECS,
  prices,
  quoteBuy,
  quoteSell,
} from "@lineup/shared";
import { BOT_CANDIDATES } from "./mock-data";

export interface Position {
  cash: number;
  shares: number[];
  /** Average-cost basis (USDC, fees included) per suspect. */
  cost: number[];
  firstBuyT: (number | null)[];
}

export interface RoundState {
  t: number;
  q: number[];
  cluesShown: number;
  pauseUntil: number;
  status: "live" | "closed";
  history: { t: number; p: number[] }[];
  pos: Position;
  rng: number;
  nextBotAt: number;
  notice: string | null;
}

export const DEPOSIT = 100;

export function initialState(): RoundState {
  const q = [0, 0, 0, 0];
  return {
    t: 0,
    q,
    cluesShown: 1,
    pauseUntil: CLUE_PAUSE_SECS,
    status: "live",
    history: [{ t: 0, p: prices(q, LMSR_B_USDC) }],
    pos: { cash: DEPOSIT, shares: [0, 0, 0, 0], cost: [0, 0, 0, 0], firstBuyT: [null, null, null, null] },
    rng: 20261121,
    nextBotAt: 3,
    notice: null,
  };
}

/** mulberry32: returns [value in 0..1, next state]. */
function rand(state: number): [number, number] {
  const t = (state + 0x6d2b79f5) >>> 0;
  let r = Math.imul(t ^ (t >>> 15), 1 | t);
  r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
  return [((r ^ (r >>> 14)) >>> 0) / 4294967296, t];
}

const pushHistory = (s: RoundState): RoundState => ({
  ...s,
  history: [...s.history, { t: s.t, p: prices(s.q, LMSR_B_USDC) }].slice(-240),
});

export type Action =
  | { type: "tick"; dt: number }
  | { type: "trade"; side: "buy" | "sell"; suspect: number; shares: number }
  | { type: "dismiss" }
  | { type: "reset" };

export function tradeBlockReason(s: RoundState): string | null {
  if (s.status === "closed") return "Trading is closed.";
  if (s.t < 0) return `The round starts in ${Math.ceil(-s.t)}s.`;
  if (s.t < s.pauseUntil) return `Trading resumes in ${Math.ceil(s.pauseUntil - s.t)}s.`;
  return null;
}

export function reducer(s: RoundState, a: Action): RoundState {
  switch (a.type) {
    case "reset":
      return initialState();
    case "dismiss":
      return { ...s, notice: null };
    case "tick": {
      if (s.status === "closed") return s;
      let n: RoundState = { ...s, t: Math.min(ROUND_LENGTH_SECS, s.t + a.dt) };
      const shown = Math.min(CLUE_COUNT, Math.floor(n.t / CLUE_INTERVAL_SECS) + 1);
      if (shown > n.cluesShown) {
        n = { ...n, cluesShown: shown, pauseUntil: (shown - 1) * CLUE_INTERVAL_SECS + CLUE_PAUSE_SECS };
        n = pushHistory(n);
      }
      // Bots obey the same pause as everyone else.
      while (n.nextBotAt <= n.t && n.t < ROUND_LENGTH_SECS) {
        const at = n.nextBotAt;
        const [r1, g] = rand(n.rng);
        const [r2, g2] = rand(g);
        const [r3, g3] = rand(g2);
        const [r4, g4] = rand(g3);
        n = { ...n, rng: g4, nextBotAt: at + 0.8 + r4 * 1.6 };
        if (at < n.pauseUntil) continue;
        const cands = BOT_CANDIDATES[n.cluesShown - 1] ?? [0, 1, 2, 3];
        if (r1 < 0.78) {
          const i = cands[Math.floor(r2 * cands.length)]!;
          const shares = 3 + Math.floor(r3 * 18);
          n = { ...n, q: n.q.map((x, j) => (j === i ? x + shares : x)) };
        } else {
          const out = [0, 1, 2, 3].filter((i) => !cands.includes(i) && n.q[i]! > 4);
          if (out.length) {
            const i = out[Math.floor(r2 * out.length)]!;
            const shares = Math.min(n.q[i]!, 3 + Math.floor(r3 * 12));
            n = { ...n, q: n.q.map((x, j) => (j === i ? x - shares : x)) };
          }
        }
        n = pushHistory({ ...n, t: at });
        n = { ...n, t: Math.min(ROUND_LENGTH_SECS, s.t + a.dt) };
      }
      if (n.t >= ROUND_LENGTH_SECS) n = { ...n, status: "closed" };
      return n;
    }
    case "trade": {
      const block = tradeBlockReason(s);
      if (block) return { ...s, notice: block };
      const { suspect: i, shares, side } = a;
      if (!Number.isInteger(shares) || shares < MIN_TRADE_SHARES || shares > MAX_TRADE_SHARES) {
        return { ...s, notice: `Trade between ${MIN_TRADE_SHARES} and ${MAX_TRADE_SHARES} shares.` };
      }
      const pos = { ...s.pos, shares: [...s.pos.shares], cost: [...s.pos.cost], firstBuyT: [...s.pos.firstBuyT] };
      const q = [...s.q];
      if (side === "buy") {
        const qt = quoteBuy(s.q, LMSR_B_USDC, i, shares, FEE_BPS);
        if (qt.total > pos.cash) return { ...s, notice: "Not enough cash for that many shares." };
        pos.cash -= qt.total;
        pos.shares[i]! += shares;
        pos.cost[i]! += qt.total;
        if (pos.firstBuyT[i] === null) pos.firstBuyT[i] = Math.round(s.t);
        q[i]! += shares;
      } else {
        if (shares > pos.shares[i]!) return { ...s, notice: "You do not hold that many shares." };
        const qt = quoteSell(s.q, LMSR_B_USDC, i, shares, FEE_BPS);
        const avg = pos.cost[i]! / pos.shares[i]!;
        pos.cash += qt.total;
        pos.cost[i]! -= avg * shares;
        pos.shares[i]! -= shares;
        q[i]! -= shares;
      }
      return pushHistory({ ...s, q, pos, notice: null });
    }
  }
}

export const currentPrices = (s: RoundState) => prices(s.q, LMSR_B_USDC);
export const positionValue = (s: RoundState, i: number) => s.pos.shares[i]! * currentPrices(s)[i]!;
export const SUSPECT_COUNT = NUM_SUSPECTS;
