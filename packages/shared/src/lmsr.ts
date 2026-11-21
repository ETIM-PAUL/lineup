/**
 * Floating-point LMSR reference model, for UI previews and mock rounds only.
 * The onchain program uses fixed-point u128 math (phase 7); this is the model it is tested against.
 * Units are whole USDC and whole shares.
 */
export const prices = (q: readonly number[], b: number): number[] => {
  const m = Math.max(...q);
  const e = q.map((x) => Math.exp((x - m) / b));
  const s = e.reduce((a, v) => a + v, 0);
  return e.map((v) => v / s);
};

/** C(q) = b * ln(sum exp(q_i / b)), computed in a numerically stable way. */
export const cost = (q: readonly number[], b: number): number => {
  const m = Math.max(...q);
  return m + b * Math.log(q.reduce((a, x) => a + Math.exp((x - m) / b), 0));
};

export interface Quote {
  /** LMSR cost (buy) or return (sell), before the fee. */
  amount: number;
  fee: number;
  /** Buy: amount + fee paid. Sell: amount - fee received. */
  total: number;
  /** total / shares, including the fee. */
  avgPrice: number;
  pricesAfter: number[];
}

const withDelta = (q: readonly number[], i: number, delta: number): number[] =>
  q.map((x, j) => (j === i ? x + delta : x));

export function quoteBuy(q: readonly number[], b: number, i: number, shares: number, feeBps = 100): Quote {
  const q2 = withDelta(q, i, shares);
  const amount = cost(q2, b) - cost(q, b);
  const fee = (amount * feeBps) / 10_000;
  return { amount, fee, total: amount + fee, avgPrice: (amount + fee) / shares, pricesAfter: prices(q2, b) };
}

export function quoteSell(q: readonly number[], b: number, i: number, shares: number, feeBps = 100): Quote {
  const q2 = withDelta(q, i, -shares);
  const amount = cost(q, b) - cost(q2, b);
  const fee = (amount * feeBps) / 10_000;
  return { amount, fee, total: amount - fee, avgPrice: (amount - fee) / shares, pricesAfter: prices(q2, b) };
}
