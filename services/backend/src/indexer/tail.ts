/**
 * Follows the program's transactions and feeds their events to the index.
 *
 * Each poll asks for signatures newer than the last one seen, reads them oldest first, and applies their events.
 * A leaderboard therefore reflects a settlement one poll after it confirms (about `pollMs`), plus the RPC's own delay.
 * A transaction that fails to read is retried on the next poll rather than skipped, so a hiccup never loses an event.
 */
import type { GameEvent } from './events';
import { GameIndex, stringify, type IndexSnapshot } from './index-state';

export interface ChainSource {
  /**
   * Up to `limit` successful transactions that come right after `after` in chain order, listed newest first.
   * It must be the OLDEST of the unseen ones, so a backlog is worked through in order and nothing is skipped.
   * `after = null` starts from the beginning of what the source is willing to read.
   */
  signaturesAfter(after: string | null, limit: number): Promise<string[]>;
  /** The logs and block time of one transaction, or null if the RPC does not have it yet. */
  transaction(signature: string): Promise<{ logs: string[]; blockTime: number } | null>;
}

export interface TailOptions {
  source: ChainSource;
  parse(logs: string[]): GameEvent[];
  index: GameIndex;
  /** Most signatures to read per poll. */
  batch?: number;
  onProgress?(p: { signature: string; events: number }): void;
}

export class Tailer {
  /** The newest signature fully applied. */
  last: string | null = null;
  constructor(private readonly o: TailOptions) {}

  /** One poll. Returns how many transactions were applied. */
  async poll(): Promise<number> {
    const sigs = await this.o.source.signaturesAfter(this.last, this.o.batch ?? 100);
    let applied = 0;
    // Oldest first, so streaks and "first claim" ordering follow chain order.
    for (const signature of [...sigs].reverse()) {
      const tx = await this.o.source.transaction(signature);
      if (!tx) break; // not readable yet: stop here and retry from this signature next poll
      const events = this.o.parse(tx.logs);
      events.forEach((e, index) => this.o.index.apply(e, { signature, index, blockTime: tx.blockTime }));
      this.last = signature;
      applied++;
      this.o.onProgress?.({ signature, events: events.length });
    }
    return applied;
  }

  /** Keeps polling until `stop()` is called. Errors are reported and polling carries on. */
  run(pollMs: number, onError: (e: Error) => void = () => {}): { stop(): void } {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        // Drain: keep going while there is more to read, so a backlog does not wait a full interval per batch.
        while (!stopped && (await this.poll()) >= (this.o.batch ?? 100)) {
          /* more waiting */
        }
      } catch (e) {
        onError(e as Error);
      }
      if (!stopped) timer = setTimeout(tick, pollMs);
    };
    void tick();
    return {
      stop() {
        stopped = true;
        if (timer) clearTimeout(timer);
      },
    };
  }

  snapshot(): string {
    return JSON.stringify({ last: this.last, state: JSON.parse(stringify(this.o.index.toJSON())) });
  }

  restore(json: string) {
    const { last, state } = JSON.parse(json) as { last: string | null; state: IndexSnapshot };
    this.last = last;
    // Rebuild into the same index object so references held elsewhere stay valid.
    const fresh = GameIndex.from(state);
    Object.assign(this.o.index, fresh);
  }
}
