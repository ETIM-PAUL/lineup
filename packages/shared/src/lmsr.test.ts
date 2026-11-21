import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { cost, prices, quoteBuy, quoteSell } from './lmsr';

const b = 100;
const zero = [0, 0, 0, 0];

// Numbers from docs/phase-01 section 5 (fee shown there at 1%).
describe('LMSR reference model', () => {
  it('starts at 0.25 each and prices sum to 1', () => {
    expect(prices(zero, b)).toEqual([0.25, 0.25, 0.25, 0.25]);
    expect(prices([5, 80, 3, 40], b).reduce((a, v) => a + v, 0)).toBeCloseTo(1, 12);
  });
  it('seed is b*ln(4)', () => {
    expect(cost(zero, b)).toBeCloseTo(138.629436, 5);
  });
  it('example 1: buy 50 B at the start', () => {
    const qt = quoteBuy(zero, b, 1, 50, 100);
    expect(qt.amount).toBeCloseTo(15.0298, 4);
    expect(qt.fee).toBeCloseTo(0.1503, 4);
    expect(qt.total).toBeCloseTo(15.1801, 4);
    expect(qt.pricesAfter[1]).toBeCloseTo(0.3547, 4);
    expect(qt.pricesAfter[0]).toBeCloseTo(0.2151, 4);
  });
  it('example 2 and 4: buy 100 more, then sell 50 back', () => {
    expect(quoteBuy([0, 50, 0, 0], b, 1, 100, 100).amount).toBeCloseTo(47.5866, 4);
    const sell = quoteSell([0, 150, 40, 0], b, 1, 50, 100);
    expect(sell.amount).toBeCloseTo(24.9947, 4);
    expect(sell.total).toBeCloseTo(24.7448, 4);
  });
  it('buying then selling the same shares never profits (fees only cost)', () => {
    const buy = quoteBuy([10, 30, 5, 0], b, 2, 40, 100);
    const sell = quoteSell([10, 30, 45, 0], b, 2, 40, 100);
    expect(sell.total).toBeLessThan(buy.total);
  });
  it('handles large q without overflow', () => {
    expect(Number.isFinite(cost([0, 100_000, 0, 0], b))).toBe(true);
  });
});

// The UI quotes costs with this float model; the program charges with fixed-point math. Both are checked
// against the same 60-digit Python reference (docs/phase-07), so a previewed price is the charged price
// to well under a thousandth of a cent.
describe('float model vs the 60-digit reference (10,000 trades)', () => {
  const vectors = JSON.parse(
    readFileSync(resolve(__dirname, '../test-vectors/lmsr.json'), 'utf8'),
  ) as { sequences: { b: number; trades: [number, number, number, number][] }[] };

  it('previews every reference trade to within 0.000001 USDC', () => {
    let count = 0;
    let worst = 0;
    for (const seq of vectors.sequences) {
      const b = seq.b / 1e6;
      let q = [0, 0, 0, 0];
      for (const [i, side, shares, exactE6] of seq.trades) {
        const quote = side === 0 ? quoteBuy(q, b, i, shares, 0) : quoteSell(q, b, i, shares, 0);
        const exact = exactE6 / 1e12; // base units x 1e6 -> whole USDC
        worst = Math.max(worst, Math.abs(quote.amount - exact));
        q = q.map((x, j) => (j === i ? x + (side === 0 ? shares : -shares) : x));
        count++;
      }
    }
    expect(count).toBe(10_000);
    expect(worst).toBeLessThan(1e-6);
  });
});
