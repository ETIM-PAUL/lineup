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
