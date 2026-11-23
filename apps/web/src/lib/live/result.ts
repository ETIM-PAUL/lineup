import { CLUE_INTERVAL_SECS, ROUND_LENGTH_SECS } from "@lineup/shared";
import type { LivePosition, LiveReceipt } from "./decode";

/** Mirrors programs/lineup/src/state/case_file.rs. The program decides the real variant; this only previews it. */
export type VariantName = "Plain file" | "Early read" | "Close call";
export const EARLY_READ_SECS = 2 * CLUE_INTERVAL_SECS;
export const EARLY_READ_PRICE = 0.35;
export const CLOSE_CALL_LAST_SECS = 60;

export function previewVariant(firstBuyT: number, entryPrice: number, roundLen = ROUND_LENGTH_SECS): VariantName {
  if (firstBuyT < EARLY_READ_SECS && entryPrice < EARLY_READ_PRICE) return "Early read";
  if (firstBuyT >= roundLen - CLOSE_CALL_LAST_SECS) return "Close call";
  return "Plain file";
}

export interface Result {
  culpritShares: number;
  /** Average price paid per culprit share, or null when none were held. */
  avgEntry: number | null;
  firstBuyT: number | null;
  /** Cost basis of every position still held, so a loser can see what they lost. */
  totalCostHeld: number;
  cash: number;
  payout: number;
  deposit: number;
  profit: number;
  /** True when the player held the culprit and so can mint a case file. */
  eligible: boolean;
  variant: VariantName | null;
}

/**
 * What a player is owed after the reveal: leftover cash plus 1 USDC for every share of the culprit (the program's
 * `claim_payout`). Profit is the payout minus the deposit.
 */
export function computeResult(p: LivePosition, r: LiveReceipt, winner: number, roundLen = ROUND_LENGTH_SECS): Result {
  const culpritShares = p.shares[winner] ?? 0;
  const cost = p.cost[winner] ?? 0;
  const avgEntry = culpritShares > 0 ? cost / culpritShares : null;
  const firstBuyT = p.firstBuyT[winner] ?? null;
  const payout = p.cash + culpritShares;
  return {
    culpritShares,
    avgEntry,
    firstBuyT,
    totalCostHeld: p.cost.reduce((a, x) => a + x, 0),
    cash: p.cash,
    payout,
    deposit: r.deposited,
    profit: payout - r.deposited,
    eligible: culpritShares > 0,
    variant: culpritShares > 0 && avgEntry !== null && firstBuyT !== null ? previewVariant(firstBuyT, avgEntry, roundLen) : null,
  };
}
