import { describe, expect, it } from 'vitest';
import { decide, DEFAULT_CONFIG, type Action, type Snapshot } from './decide';
import { FakeChain, START, END } from './fake-chain';
import { runKeeper, type Secrets } from './keeper';

const cfg = DEFAULT_CONFIG;

function harness(chain: FakeChain) {
  const asked: string[] = [];
  const secrets: Secrets = {
    async clue(i) {
      asked.push(`clue:${i}@${chain.t}`);
      return { text: `clue ${i}`, salt: new Uint8Array(32) };
    },
    async culprit() {
      asked.push(`culprit@${chain.status}`);
      return { culprit: 2, salt: new Uint8Array(32) };
    },
  };
  return { asked, secrets };
}

describe('keeper: a round from draw to reveal with no manual steps', () => {
  it('runs every step in order and finishes with all positions back on Solana', async () => {
    const chain = new FakeChain(3);
    const { secrets } = harness(chain);
    const report = await runKeeper({ chain, secrets, now: chain.now, sleep: (ms) => chain.sleep(ms), pollMs: 1_000 });

    expect(chain.sent).toEqual([
      'request_draw',
      'open_round',
      'delegate_market',
      ...Array.from({ length: 8 }, (_, i) => `release_clue:${i}`),
      'close_market',
      'finalize_close',
      'reveal',
      'undelegate_positions',
    ]);
    expect(chain.status).toBe('revealed');
    expect(chain.rollup).toEqual([]);
    expect(report.reason).toMatch(/every position is back/);
    expect(report.retries).toBe(0);
  });

  it('releases each clue within a poll of its due time, and closes at the end', async () => {
    const chain = new FakeChain(0);
    const { secrets } = harness(chain);
    const times: Record<string, number> = {};
    const orig = chain.exec.bind(chain);
    chain.exec = async (a, s) => {
      await orig(a, s);
      times[a.kind === 'release_clue' ? `clue${a.index}` : a.kind] = chain.t;
    };
    await runKeeper({ chain, secrets, now: chain.now, sleep: (ms) => chain.sleep(ms), pollMs: 1_000 });
    for (let i = 0; i < 8; i++) {
      const due = START + i * 30;
      expect(times[`clue${i}`]).toBeGreaterThanOrEqual(due);
      expect(times[`clue${i}`]).toBeLessThanOrEqual(due + 5);
    }
    expect(times.close_market).toBeGreaterThanOrEqual(END);
    expect(times.close_market).toBeLessThanOrEqual(END + 5);
  });

  it('asks for a clue only when it is due and for the culprit only once the round is closed', async () => {
    const chain = new FakeChain(1);
    const { secrets, asked } = harness(chain);
    await runKeeper({ chain, secrets, now: chain.now, sleep: (ms) => chain.sleep(ms), pollMs: 1_000 });
    for (let i = 0; i < 8; i++) {
      const at = Number(asked.find((a) => a.startsWith(`clue:${i}@`))!.split('@')[1]);
      expect(at).toBeGreaterThanOrEqual(START + i * 30);
    }
    expect(asked.filter((a) => a.startsWith('culprit'))).toEqual(['culprit@closed']);
  });

  it('retries a failed step and carries on', async () => {
    const chain = new FakeChain(2);
    chain.failNext = { open_round: 2, release_clue: 1, close_market: 3 };
    const { secrets } = harness(chain);
    const report = await runKeeper({ chain, secrets, now: chain.now, sleep: (ms) => chain.sleep(ms) });
    expect(chain.status).toBe('revealed');
    expect(report.retries).toBe(6);
    expect(chain.sent.filter((s) => s === 'open_round')).toHaveLength(1);
  });

  it('gives up loudly when a step never works', async () => {
    const chain = new FakeChain(0);
    chain.failNext = { request_draw: 99 };
    const { secrets } = harness(chain);
    await expect(
      runKeeper({ chain, secrets, now: chain.now, sleep: (ms) => chain.sleep(ms), maxRetries: 3 }),
    ).rejects.toThrow(/stuck on request_draw/);
  });

  it('a restarted keeper continues from the chain and repeats nothing', async () => {
    const chain = new FakeChain(2);
    const { secrets } = harness(chain);
    // First keeper dies after the third clue.
    let n = 0;
    const dying = { ...chain, snapshot: () => chain.snapshot(), exec: chain.exec.bind(chain) } as FakeChain;
    dying.exec = async (a, s) => {
      await chain.exec(a, s);
      if (a.kind === 'release_clue' && ++n === 3) throw Object.assign(new Error('crash'), { fatal: true });
    };
    await expect(
      runKeeper({ chain: dying, secrets, now: chain.now, sleep: (ms) => chain.sleep(ms), maxRetries: 1 }),
    ).rejects.toThrow();
    const before = [...chain.sent];
    expect(before.filter((s) => s.startsWith('release_clue'))).toHaveLength(3);

    await runKeeper({ chain, secrets, now: chain.now, sleep: (ms) => chain.sleep(ms) });
    const clues = chain.sent.filter((s) => s.startsWith('release_clue'));
    expect(clues).toEqual(Array.from({ length: 8 }, (_, i) => `release_clue:${i}`));
    expect(chain.status).toBe('revealed');
    expect(chain.rollup).toEqual([]);
  });
});

describe('decide', () => {
  const base: Snapshot = {
    round: { status: 'open', startTs: START, endTs: END },
    draw: 'drawn',
    market: { place: 'rollup', trading: true, nextClue: 0 },
    positionsOnRollup: [],
  };
  const at = (s: Partial<Snapshot>, now: number) => decide({ ...base, ...s }, now, cfg);

  it('never sends a clue early or out of order, and waits with the due time', () => {
    expect(at({ market: { ...base.market, nextClue: 3 } }, START + 89)).toMatchObject({ kind: 'wait', until: START + 90 });
    expect(at({ market: { ...base.market, nextClue: 3 } }, START + 90)).toEqual({ kind: 'release_clue', index: 3 });
    // If the keeper was late, it still sends the lowest missing clue first.
    expect(at({ market: { ...base.market, nextClue: 1 } }, START + 200)).toEqual({ kind: 'release_clue', index: 1 });
  });

  it('closes at the end even if clues are missing, and never delegates after the end', () => {
    expect(at({ market: { ...base.market, nextClue: 2 } }, END)).toEqual({ kind: 'close_market' });
    expect(at({ market: { place: 'base', trading: true, nextClue: 0 } }, END)).toMatchObject({ kind: 'done' });
    expect(at({ market: { place: 'base', trading: true, nextClue: 0 } }, END - 1)).toEqual({ kind: 'delegate_market' });
  });

  it('does not send a clue after the end while it waits to close', () => {
    const c = { ...cfg, closeAfterSecs: 10 };
    const s = { ...base, market: { ...base.market, nextClue: 7 } };
    expect(decide(s, END + 5, c)).toMatchObject({ kind: 'wait', until: END + 10 });
    expect(decide(s, END + 10, c)).toEqual({ kind: 'close_market' });
  });

  it('waits for the oracle and does not request a second draw', () => {
    const sched = { round: { ...base.round, status: 'scheduled' as const } };
    expect(at({ ...sched, draw: 'requested' }, START - 100)).toMatchObject({ kind: 'wait', until: null });
    expect(at({ ...sched, draw: 'none' }, START - 121)).toMatchObject({ kind: 'wait', until: START - 120 });
    expect(at({ ...sched, draw: 'none' }, START - 120)).toEqual({ kind: 'request_draw' });
    expect(at({ ...sched, draw: 'drawn' }, START - 100)).toEqual({ kind: 'open_round' });
  });

  it('batches undelegation and stops when refund or settled', () => {
    const many = Array.from({ length: 20 }, (_, i) => `p${i}`);
    const a = at({ round: { ...base.round, status: 'revealed' }, positionsOnRollup: many }, END + 10);
    expect(a).toMatchObject({ kind: 'undelegate_positions' });
    expect((a as { positions: string[] }).positions).toHaveLength(cfg.undelegateBatch);
    for (const status of ['refund', 'settled'] as const) {
      expect(at({ round: { ...base.round, status } }, END)).toMatchObject({ kind: 'done' });
    }
  });
});
