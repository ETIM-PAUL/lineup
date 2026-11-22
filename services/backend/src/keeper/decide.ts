/**
 * What the automation does next, as a pure function of what is on chain and the clock.
 *
 * The keeper holds no state of its own: every step re-reads the chain and asks `decide`. So a crashed or
 * restarted keeper continues where the round is, and running two keepers is safe (the program rejects
 * the repeat of any step). This is the phase 10 "no manual transactions" loop:
 *
 *   request_draw -> (VRF callback) -> open_round -> delegate_market -> release_clue x8 -> close_market
 *   -> finalize_close -> reveal -> undelegate_positions
 */

export type RoundStatus = 'scheduled' | 'open' | 'closed' | 'revealed' | 'refund' | 'settled';
export type DrawStatus = 'none' | 'requested' | 'drawn';
/** Where the Market account lives right now. */
export type MarketPlace = 'missing' | 'base' | 'rollup';

export interface Snapshot {
  round: { status: RoundStatus; startTs: number; endTs: number };
  draw: DrawStatus;
  market: { place: MarketPlace; trading: boolean; nextClue: number };
  /** Positions of this round that are still delegated to the rollup. */
  positionsOnRollup: string[];
}

export interface KeeperConfig {
  clueCount: number;
  clueIntervalSecs: number;
  /** How long before the start the VRF draw is requested. */
  drawLeadSecs: number;
  /** Positions undelegated per step. */
  undelegateBatch: number;
  /** Seconds to wait after the end before closing. 0 in production (the program already rejects late trades); tests use it to snapshot the rollup first. */
  closeAfterSecs: number;
}

export const DEFAULT_CONFIG: KeeperConfig = {
  clueCount: 8,
  clueIntervalSecs: 30,
  drawLeadSecs: 120,
  undelegateBatch: 8,
  closeAfterSecs: 0,
};

export type Action =
  | { kind: 'request_draw' }
  | { kind: 'open_round' }
  | { kind: 'delegate_market' }
  | { kind: 'release_clue'; index: number }
  | { kind: 'close_market' }
  | { kind: 'finalize_close' }
  | { kind: 'reveal' }
  | { kind: 'undelegate_positions'; positions: string[] }
  | { kind: 'wait'; until: number | null; reason: string }
  | { kind: 'done'; reason: string };

export const clueDueAt = (s: Snapshot, index: number, cfg: KeeperConfig) =>
  s.round.startTs + index * cfg.clueIntervalSecs;

export function decide(s: Snapshot, now: number, cfg: KeeperConfig = DEFAULT_CONFIG): Action {
  const { round, market } = s;
  switch (round.status) {
    case 'refund':
    case 'settled':
      return { kind: 'done', reason: `round is ${round.status}` };

    case 'scheduled': {
      if (now >= round.endTs) return { kind: 'done', reason: 'round ended before it opened' };
      if (s.draw === 'none') {
        const at = round.startTs - cfg.drawLeadSecs;
        return now >= at ? { kind: 'request_draw' } : { kind: 'wait', until: at, reason: 'draw not due' };
      }
      if (s.draw === 'requested') return { kind: 'wait', until: null, reason: 'waiting for the VRF callback' };
      return { kind: 'open_round' };
    }

    case 'open': {
      if (market.place === 'base') {
        if (!market.trading) return { kind: 'finalize_close' };
        if (now >= round.endTs) return { kind: 'done', reason: 'market was never delegated; the round will refund' };
        return { kind: 'delegate_market' };
      }
      if (market.place === 'missing') return { kind: 'wait', until: null, reason: 'market not created yet' };
      // On the rollup.
      if (now >= round.endTs + cfg.closeAfterSecs) return { kind: 'close_market' };
      // The program rejects clues once the round has ended, so only wait for the (delayed) close.
      if (now >= round.endTs) return { kind: 'wait', until: round.endTs + cfg.closeAfterSecs, reason: 'close grace' };
      if (market.nextClue < cfg.clueCount) {
        const due = clueDueAt(s, market.nextClue, cfg);
        if (now >= due) return { kind: 'release_clue', index: market.nextClue };
        return { kind: 'wait', until: Math.min(due, round.endTs + cfg.closeAfterSecs), reason: `clue ${market.nextClue} not due` };
      }
      return { kind: 'wait', until: round.endTs + cfg.closeAfterSecs, reason: 'all clues out, waiting for the end' };
    }

    case 'closed':
      return { kind: 'reveal' };

    case 'revealed':
      if (s.positionsOnRollup.length > 0) {
        return { kind: 'undelegate_positions', positions: s.positionsOnRollup.slice(0, cfg.undelegateBatch) };
      }
      return { kind: 'done', reason: 'revealed, every position is back on Solana' };
  }
}
