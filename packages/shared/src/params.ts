/**
 * Game parameters. Single source of truth, mirrors docs/phase-01 (decided values).
 * The onchain program (phase 4+) must use the same numbers.
 */
export const USDC_DECIMALS = 6;
export const SHARE_DECIMALS = 6;

export const NUM_SUSPECTS = 4;
export const CLUE_COUNT = 8;

export const ROUND_LENGTH_SECS = 240;
export const CLUE_INTERVAL_SECS = 30;
/** Trading is paused this long after each clue (phase 16 front-running fix). */
export const CLUE_PAUSE_SECS = 5;

/** LMSR liquidity parameter, in whole USDC. Worst-case house loss = b * ln(4). */
export const LMSR_B_USDC = 100;
/** Trade fee in basis points (1%). */
export const FEE_BPS = 100;

/** Trade size limits in whole shares. */
export const MIN_TRADE_SHARES = 1;
export const MAX_TRADE_SHARES = 100;

/** After Closed with no reveal, anyone may open the refund path. */
export const REVEAL_TIMEOUT_SECS = 10 * 60;
/** Winners and refund claimers have this long before the treasury sweeps leftovers. */
export const CLAIM_WINDOW_SECS = 7 * 24 * 60 * 60;

/** Seconds after open at which clue `i` is released. */
export const clueReleaseTime = (i: number): number => i * CLUE_INTERVAL_SECS;

/** Worst-case house loss per round in whole USDC: b * ln(NUM_SUSPECTS). */
export const worstCaseLossUsdc = (b: number = LMSR_B_USDC): number => b * Math.log(NUM_SUSPECTS);
