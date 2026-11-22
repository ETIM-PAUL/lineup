/**
 * Checks run on the final state of a round after it has been committed back to Solana.
 * Pure functions on plain bigints so they can be unit-tested without a cluster.
 */
import { cost } from '@lineup/shared';

export interface FinalMarket {
  q: bigint[];
  collected: bigint;
  fees: bigint;
  trades: number;
}
export interface FinalPosition {
  cash: bigint;
  shares: bigint[];
  trades: number;
}

export interface Problem {
  check: string;
  detail: string;
}

/** Two copies of the same state (ER snapshot vs Solana after commit) must match exactly. */
export function sameMarket(er: FinalMarket, base: FinalMarket): Problem[] {
  const p: Problem[] = [];
  const eq = (name: string, a: unknown, b: unknown) => {
    if (JSON.stringify(a, (_, v) => (typeof v === 'bigint' ? v.toString() : v)) !== JSON.stringify(b, (_, v) => (typeof v === 'bigint' ? v.toString() : v)))
      p.push({ check: 'market matches ER snapshot', detail: `${name}: ER ${String(a)} vs Solana ${String(b)}` });
  };
  eq('q', er.q, base.q);
  eq('collected', er.collected, base.collected);
  eq('fees', er.fees, base.fees);
  eq('trades', er.trades, base.trades);
  return p;
}

export function samePosition(name: string, er: FinalPosition, base: FinalPosition): Problem[] {
  const same = er.cash === base.cash && er.trades === base.trades && er.shares.every((s, i) => s === base.shares[i]);
  return same ? [] : [{ check: 'position matches ER snapshot', detail: `${name}: ER ${fmt(er)} vs Solana ${fmt(base)}` }];
}
const fmt = (p: FinalPosition) => `cash ${p.cash} shares [${p.shares.join(',')}] trades ${p.trades}`;

/**
 * Conservation on the committed state:
 *  - shares held by players equal the shares outstanding in the market, per suspect
 *  - cash held + pool collected + fees equals everything the players deposited
 *  - trade counts agree
 */
export function conservation(market: FinalMarket, positions: FinalPosition[], totalDeposited: bigint): Problem[] {
  const p: Problem[] = [];
  for (let i = 0; i < market.q.length; i++) {
    const held = positions.reduce((a, x) => a + x.shares[i]!, 0n);
    if (held !== market.q[i]) p.push({ check: 'shares conserved', detail: `suspect ${i}: players hold ${held}, market q ${market.q[i]}` });
  }
  const cash = positions.reduce((a, x) => a + x.cash, 0n);
  if (cash + market.collected + market.fees !== totalDeposited)
    p.push({
      check: 'value conserved',
      detail: `cash ${cash} + collected ${market.collected} + fees ${market.fees} = ${cash + market.collected + market.fees}, deposited ${totalDeposited}`,
    });
  const trades = positions.reduce((a, x) => a + x.trades, 0);
  if (trades !== market.trades) p.push({ check: 'trade count', detail: `positions ${trades} vs market ${market.trades}` });
  return p;
}

/**
 * The pool must cover the exact LMSR cost C(q) - C(0) (invariant I1) and, thanks to rounding in the
 * vault's favour, exceed it only by rounding dust. Tolerance is in whole USDC.
 */
export function poolMatchesLmsr(market: FinalMarket, bUsdc: number, tolerance = 0.01): Problem[] {
  const q = market.q.map((x) => Number(x) / 1e6);
  const exact = cost(q, bUsdc) - cost([0, 0, 0, 0], bUsdc);
  const got = Number(market.collected) / 1e6;
  const diff = got - exact;
  if (diff < -1e-6 || diff > tolerance)
    return [{ check: 'pool matches LMSR', detail: `collected ${got.toFixed(6)} vs C(q)-C(0) ${exact.toFixed(6)} (diff ${diff.toFixed(6)})` }];
  return [];
}
