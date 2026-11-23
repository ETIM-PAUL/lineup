/** A small fixed-window limiter and a time-boxed cache, so a public endpoint cannot be used to hammer the RPC. */
export class RateLimiter {
  private hits = new Map<string, { start: number; n: number }>();
  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  /** True if this caller may go ahead. */
  allow(key: string, now: number): boolean {
    if (this.hits.size > 10_000) for (const [k, v] of this.hits) if (now - v.start >= this.windowMs) this.hits.delete(k);
    const h = this.hits.get(key);
    if (!h || now - h.start >= this.windowMs) {
      this.hits.set(key, { start: now, n: 1 });
      return true;
    }
    h.n++;
    return h.n <= this.max;
  }
}

/** Runs `load` at most once per `ttlMs`; callers that arrive while it is running share the same promise. */
export function cached<T>(load: () => Promise<T>, ttlMs: number, now: () => number = Date.now): () => Promise<T> {
  let value: { at: number; v: T } | null = null;
  let inflight: Promise<T> | null = null;
  return async () => {
    if (value && now() - value.at < ttlMs) return value.v;
    inflight ??= load()
      .then((v) => {
        value = { at: now(), v };
        return v;
      })
      .finally(() => {
        inflight = null;
      });
    return inflight;
  };
}
