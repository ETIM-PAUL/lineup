import { describe, expect, it } from 'vitest';
import {
  CLUE_COUNT,
  CLUE_INTERVAL_SECS,
  CLUE_PAUSE_SECS,
  ROUND_LENGTH_SECS,
  clueReleaseTime,
  worstCaseLossUsdc,
} from './params';

describe('game params (phase 1)', () => {
  it('releases 8 clues, the last 30s before close', () => {
    expect(CLUE_COUNT).toBe(8);
    expect(clueReleaseTime(0)).toBe(0);
    expect(clueReleaseTime(CLUE_COUNT - 1)).toBe(210);
    expect(ROUND_LENGTH_SECS - clueReleaseTime(CLUE_COUNT - 1)).toBe(CLUE_INTERVAL_SECS);
  });
  it('pause is shorter than the clue interval', () => {
    expect(CLUE_PAUSE_SECS).toBeLessThan(CLUE_INTERVAL_SECS);
  });
  it('worst-case loss for b=100 is 138.63 USDC', () => {
    expect(worstCaseLossUsdc()).toBeCloseTo(138.629436, 5);
  });
});
