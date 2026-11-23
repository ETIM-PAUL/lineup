import { describe, expect, it } from 'vitest';
import { cached, RateLimiter } from './ratelimit';

describe('RateLimiter', () => {
  it('lets a caller make `max` requests per window, then refuses until the window passes', () => {
    const r = new RateLimiter(3, 60_000);
    expect([1, 2, 3, 4].map(() => r.allow('a', 0))).toEqual([true, true, true, false]);
    expect(r.allow('b', 0)).toBe(true); // other callers are separate
    expect(r.allow('a', 59_999)).toBe(false);
    expect(r.allow('a', 60_000)).toBe(true);
  });
});

describe('cached', () => {
  it('runs the loader once per ttl and shares one call between simultaneous callers', async () => {
    let calls = 0;
    let t = 0;
    const get = cached(async () => ++calls, 5_000, () => t);
    expect(await Promise.all([get(), get(), get()])).toEqual([1, 1, 1]);
    t = 4_999;
    expect(await get()).toBe(1);
    t = 5_000;
    expect(await get()).toBe(2);
    expect(calls).toBe(2);
  });
  it('does not keep a failure', async () => {
    let n = 0;
    const get = cached(async () => { if (++n === 1) throw new Error('rpc'); return n; }, 5_000, () => 0);
    await expect(get()).rejects.toThrow('rpc');
    expect(await get()).toBe(2);
  });
});
