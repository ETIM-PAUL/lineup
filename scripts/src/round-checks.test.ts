import { describe, expect, it } from 'vitest';
import { conservation, poolMatchesLmsr, sameMarket, samePosition } from './round-checks';

const U = 1_000_000n;
const market = { q: [0n, 5n * U, 0n, 0n], collected: 2_598_000n, fees: 26_000n, trades: 2 };

describe('round checks', () => {
  it('accepts a consistent round', () => {
    const positions = [
      { cash: 47_000_000n, shares: [0n, 5n * U, 0n, 0n], trades: 1 },
      { cash: 50_000_000n - 0n, shares: [0n, 0n, 0n, 0n], trades: 1 },
    ];
    // deposits = cash + collected + fees
    const deposited = 47_000_000n + 50_000_000n + market.collected + market.fees;
    expect(conservation(market, positions, deposited)).toEqual([]);
  });

  it('flags shares, value and trade-count breaks', () => {
    const positions = [{ cash: 1n, shares: [0n, 4n * U, 0n, 0n], trades: 5 }];
    const checks = conservation(market, positions, 100n).map((p) => p.check);
    expect(checks).toEqual(['shares conserved', 'value conserved', 'trade count']);
  });

  it('flags a market or position that changed between the ER and Solana', () => {
    expect(sameMarket(market, { ...market })).toEqual([]);
    expect(sameMarket(market, { ...market, collected: market.collected + 1n })).toHaveLength(1);
    const pos = { cash: 5n, shares: [1n, 0n, 0n, 0n], trades: 1 };
    expect(samePosition('a', pos, { ...pos })).toEqual([]);
    expect(samePosition('a', pos, { ...pos, shares: [0n, 1n, 0n, 0n] })).toHaveLength(1);
  });

  it('checks the pool against the exact LMSR cost', () => {
    // b = 100, 5 shares of one suspect: C = 100 ln(3 + e^0.05) - 100 ln 4
    const exact = 100 * Math.log(3 + Math.exp(0.05)) - 100 * Math.log(4);
    const ok = { ...market, collected: BigInt(Math.ceil(exact * 1e6)) };
    expect(poolMatchesLmsr(ok, 100)).toEqual([]);
    expect(poolMatchesLmsr({ ...ok, collected: ok.collected - 1_000n }, 100)).toHaveLength(1);
    expect(poolMatchesLmsr({ ...ok, collected: ok.collected + 100_000n }, 100)).toHaveLength(1);
  });
});
