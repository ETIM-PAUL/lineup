import { describe, expect, it } from "vitest";
import { quoteBuy } from "@lineup/shared";
import { LMSR_B_USDC, FEE_BPS } from "@lineup/shared";
import { currentPrices, initialState, reducer, tradeBlockReason, type RoundState } from "./mock-round";

const run = (s: RoundState, secs: number, step = 0.25) => {
  for (let t = 0; t < secs; t += step) s = reducer(s, { type: "tick", dt: step });
  return s;
};

describe("mock round engine", () => {
  it("starts at 25% each with $100 and a post-clue pause", () => {
    const s = initialState();
    expect(currentPrices(s)).toEqual([0.25, 0.25, 0.25, 0.25]);
    expect(s.pos.cash).toBe(100);
    expect(tradeBlockReason(s)).toMatch(/resumes in 5s/);
    expect(reducer(s, { type: "trade", side: "buy", suspect: 2, shares: 10 }).pos.shares[2]).toBe(0);
  });

  it("a buy costs exactly the LMSR quote with the fee, and moves the odds", () => {
    const s = run(initialState(), 6, 0.1);
    const before = s.pos.cash;
    const expected = quoteBuy(s.q, LMSR_B_USDC, 2, 10, FEE_BPS).total;
    const after = reducer(s, { type: "trade", side: "buy", suspect: 2, shares: 10 });
    expect(before - after.pos.cash).toBeCloseTo(expected, 10);
    expect(after.pos.shares[2]).toBe(10);
    expect(currentPrices(after)[2]!).toBeGreaterThan(currentPrices(s)[2]!);
  });

  it("rejects trades the player cannot afford or hold", () => {
    const s = run(initialState(), 6, 0.1);
    // 100 shares costs about $36 at the start, so cash runs out on the third or fourth buy.
    let poor = s;
    let buys = 0;
    while (!poor.notice && buys < 6) {
      poor = reducer(poor, { type: "trade", side: "buy", suspect: 2, shares: 100 });
      buys++;
    }
    expect(poor.notice).toMatch(/Not enough cash/);
    expect(buys).toBeGreaterThanOrEqual(3);
    expect(poor.pos.cash).toBeGreaterThanOrEqual(0);
    expect(reducer(s, { type: "trade", side: "sell", suspect: 2, shares: 5 }).notice).toMatch(/do not hold/);
    expect(reducer(s, { type: "trade", side: "buy", suspect: 2, shares: 101 }).notice).toMatch(/between 1 and 100/);
  });

  it("selling right after buying loses money (fees)", () => {
    let s = run(initialState(), 6, 0.1);
    const start = s.pos.cash;
    s = reducer(s, { type: "trade", side: "buy", suspect: 1, shares: 20 });
    s = reducer(s, { type: "trade", side: "sell", suspect: 1, shares: 20 });
    expect(s.pos.cash).toBeLessThan(start);
    expect(s.pos.shares[1]).toBe(0);
  });

  it("runs a full round: 8 clues, closes at 240s, odds sum to 1, no negative inventory", () => {
    const s = run(initialState(), 245);
    expect(s.status).toBe("closed");
    expect(s.cluesShown).toBe(8);
    expect(s.q.every((x) => x >= 0)).toBe(true);
    expect(currentPrices(s).reduce((a, v) => a + v, 0)).toBeCloseTo(1, 10);
    expect(tradeBlockReason(s)).toMatch(/closed/);
  });

  it("is deterministic and the bots end up favouring the true culprit (Mina, id 2)", () => {
    const a = run(initialState(), 245);
    const b = run(initialState(), 245);
    expect(a.q).toEqual(b.q);
    const p = currentPrices(a);
    expect(p.indexOf(Math.max(...p))).toBe(2);
  });
});
