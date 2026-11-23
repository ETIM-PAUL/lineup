import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AddressInfo } from 'node:net';
import { BN, BorshCoder, type Idl } from '@anchor-lang/core';
import { Keypair, PublicKey } from '@solana/web3.js';
import { describe, expect, it } from 'vitest';
import { createCaseServer } from '../cases/server';
import { Vault } from '../cases/vault';
import { eventParser, type GameEvent } from './events';
import { GameIndex, utcDay } from './index-state';
import { Tailer, type ChainSource } from './tail';

const idl = JSON.parse(readFileSync(resolve(__dirname, '../../../../target/idl/lineup.json'), 'utf8')) as Idl;
const coder = new BorshCoder(idl);
const U = 1_000_000n;
const w = () => Keypair.generate().publicKey.toBase58();
const R = [w(), w(), w(), w(), w()];

/** A log line exactly as Anchor writes it: discriminator + borsh fields, base64. */
function eventLog(name: string, fields: Record<string, unknown>): string {
  const def = idl.events!.find((e) => e.name === name)!;
  const body = coder.types.encode(name, fields as never);
  return `Program data: ${Buffer.concat([Buffer.from(def.discriminator), body]).toString('base64')}`;
}
const pk = (s: string) => new PublicKey(s);
const bn = (x: bigint) => new BN(x.toString());
const claimedLog = (round: string, owner: string, payout: bigint, deposit: bigint, shares: bigint) =>
  eventLog('Claimed', { round: pk(round), owner: pk(owner), payout: bn(payout), deposit: bn(deposit), culprit_shares: bn(shares) });

const DAY0 = 1_800_000_000 - (1_800_000_000 % 86_400); // a UTC midnight
const claim = (owner: string, round: string, payout: bigint, deposit: bigint, shares: bigint): GameEvent => ({ name: 'Claimed', owner, round, payout, deposit, culpritShares: shares });
let n = 0;
const at = (blockTime: number) => ({ signature: `sig${n++}`, index: 0, blockTime });

describe('reading events from transaction logs', () => {
  const parse = eventParser(idl).parse;
  const prog = idl.address;
  const wrap = (...lines: string[]) => [`Program ${prog} invoke [1]`, ...lines, `Program ${prog} success`];

  it('decodes Claimed, Joined, Refunded and CaseFileMinted exactly as the program emits them', () => {
    const [round, owner, asset] = [w(), w(), w()];
    const logs = wrap(
      eventLog('Joined', { round: pk(round), owner: pk(owner), deposit: bn(100n * U) }),
      claimedLog(round, owner, 141_400_000n, 100n * U, 60n * U),
      eventLog('Refunded', { round: pk(round), owner: pk(owner), amount: bn(100n * U) }),
      eventLog('CaseFileMinted', { round: pk(round), owner: pk(owner), asset: pk(asset), variant: 1, entry_micro: bn(310_000n), profit_micro: bn(41_400_000n) }),
    );
    expect(parse(logs)).toEqual([
      { name: 'Joined', round, owner, deposit: 100n * U },
      { name: 'Claimed', round, owner, payout: 141_400_000n, deposit: 100n * U, culpritShares: 60n * U },
      { name: 'Refunded', round, owner, amount: 100n * U },
      { name: 'CaseFileMinted', round, owner, asset, variant: 1, entryMicro: 310_000n, profitMicro: 41_400_000n },
    ]);
  });
  it('ignores events written by other programs and garbage lines', () => {
    const [round, owner] = [w(), w()];
    const forged = claimedLog(round, owner, 999n * U, 1n, 1n);
    const logs = [`Program Other1111111111111111111111111111111111111 invoke [1]`, forged, `Program Other1111111111111111111111111111111111111 success`, ...wrap('Program data: not-base64!!', 'Program log: hello')];
    expect(parse(logs)).toEqual([]);
  });
  it('keeps our events when another program is called inside ours', () => {
    const [round, owner] = [w(), w()];
    const logs = [`Program ${prog} invoke [1]`, 'Program Tokenkeg invoke [2]', 'Program Tokenkeg success', claimedLog(round, owner, 5n, 5n, 0n), `Program ${prog} success`];
    expect(parse(logs)).toHaveLength(1);
  });
});

describe('profit, solved, streaks and rank', () => {
  it('profit is payout minus deposit, solved means culprit shares at close', () => {
    const g = new GameIndex();
    const [a, b] = [w(), w()];
    g.apply(claim(a, R[0]!, 141n * U, 100n * U, 60n * U), at(DAY0 + 100));
    g.apply(claim(b, R[0]!, 40n * U, 100n * U, 0n), at(DAY0 + 101));
    const rows = g.leaderboard('all', DAY0 + 200);
    expect(rows.map((r) => [r.wallet, r.rank, r.profit, r.solved])).toEqual([
      [a, 1, 41n * U, 1],
      [b, 2, -60n * U, 0],
    ]);
  });
  it('streaks count consecutive solved claims, a loss resets, a refund is ignored', () => {
    const g = new GameIndex();
    const p = w();
    const play = (i: number, solved: boolean) => g.apply(claim(p, R[i]!, solved ? 150n * U : 20n * U, 100n * U, solved ? 10n * U : 0n), at(DAY0 + 1_000 + i * 100));
    play(0, true);
    play(1, true);
    g.apply({ name: 'Refunded', owner: p, round: w(), amount: 100n * U }, at(DAY0 + 1_250));
    play(2, true);
    expect(g.profile(p, DAY0 + 5_000)).toMatchObject({ streak: 3, bestStreak: 3, solved: 3, played: 3 });
    play(3, false);
    expect(g.profile(p, DAY0 + 5_000)).toMatchObject({ streak: 0, bestStreak: 3, solved: 3, played: 4 });
    play(4, true);
    expect(g.profile(p, DAY0 + 5_000)).toMatchObject({ streak: 1, bestStreak: 3 });
  });
  it('orders by profit, then solved, then wallet, so equal rows never swap between refreshes', () => {
    const g = new GameIndex();
    const ws = [w(), w(), w()].sort();
    g.apply(claim(ws[2]!, R[0]!, 110n * U, 100n * U, 1n), at(DAY0 + 1));
    g.apply(claim(ws[0]!, R[0]!, 110n * U, 100n * U, 1n), at(DAY0 + 2));
    g.apply(claim(ws[1]!, R[0]!, 110n * U, 100n * U, 0n), at(DAY0 + 3));
    expect(g.leaderboard('all', DAY0 + 10).map((r) => r.wallet)).toEqual([ws[0], ws[2], ws[1]]);
  });
  it('the daily board is the current UTC day only, and the day rolls at midnight UTC', () => {
    const g = new GameIndex();
    const [early, late] = [w(), w()];
    g.apply(claim(early, R[0]!, 200n * U, 100n * U, 1n), at(DAY0 - 1)); // 23:59:59 the day before
    g.apply(claim(late, R[1]!, 150n * U, 100n * U, 1n), at(DAY0)); // exactly midnight
    expect(utcDay(DAY0 - 1)).toBe(utcDay(DAY0) - 1);
    expect(g.leaderboard('daily', DAY0 + 3_600).map((r) => r.wallet)).toEqual([late]);
    expect(g.leaderboard('daily', DAY0 - 3_600).map((r) => r.wallet)).toEqual([early]);
    expect(g.leaderboard('all', DAY0 + 3_600).map((r) => r.wallet)).toEqual([early, late]);
  });
  it('profiles carry case files, rank and recent rounds, and exist from the first join', () => {
    const g = new GameIndex();
    const p = w();
    g.apply({ name: 'Joined', owner: p, round: R[0]!, deposit: 100n * U }, at(DAY0));
    expect(g.profile(p, DAY0)).toMatchObject({ played: 0, solved: 0, profit: 0n, rank: null });
    g.apply(claim(p, R[0]!, 150n * U, 100n * U, 5n * U), at(DAY0 + 10));
    g.apply({ name: 'CaseFileMinted', owner: p, round: R[0]!, asset: w(), variant: 1, entryMicro: 1n, profitMicro: 1n }, at(DAY0 + 11));
    const prof = g.profile(p, DAY0 + 20)!;
    expect(prof).toMatchObject({ rank: 1, played: 1, solved: 1 });
    expect(prof.caseFiles).toHaveLength(1);
    expect(prof.recent[0]).toMatchObject({ round: R[0], solved: true });
    expect(g.profile(w(), DAY0)).toBeNull();
  });
  it('applies an event once even if the same transaction is read again', () => {
    const g = new GameIndex();
    const p = w();
    const s = { signature: 'same', index: 0, blockTime: DAY0 };
    expect(g.apply(claim(p, R[0]!, 150n * U, 100n * U, 1n), s)).toBe(true);
    expect(g.apply(claim(p, R[0]!, 150n * U, 100n * U, 1n), s)).toBe(false);
    expect(g.profile(p, DAY0)!.profit).toBe(50n * U);
  });
});

/** A chain that can be extended, like the real one. Signatures are returned newest first. */
class FakeChain implements ChainSource {
  txs: { sig: string; logs: string[]; blockTime: number; hidden: boolean }[] = [];
  reads = 0;
  add(logs: string[], blockTime: number, hidden = false) {
    this.txs.push({ sig: `tx${this.txs.length}`, logs, blockTime, hidden });
  }
  async signaturesAfter(after: string | null, limit: number) {
    const start = after === null ? 0 : this.txs.findIndex((t) => t.sig === after) + 1;
    return this.txs.slice(start, start + limit).map((t) => t.sig).reverse();
  }
  async transaction(sig: string) {
    this.reads++;
    const t = this.txs.find((x) => x.sig === sig)!;
    return t.hidden ? null : { logs: t.logs, blockTime: t.blockTime };
  }
}
const prog = idl.address;
const withEvent = (log: string) => [`Program ${prog} invoke [1]`, log, `Program ${prog} success`];

describe('following the chain', () => {
  it('a settlement shows on the leaderboard after one poll, and nothing is read twice', async () => {
    const chain = new FakeChain();
    const index = new GameIndex();
    const t = new Tailer({ source: chain, parse: eventParser(idl).parse, index });
    const p = w();
    expect(await t.poll()).toBe(0);
    chain.add(withEvent(claimedLog(R[0]!, p, 150n * U, 100n * U, 5n * U)), DAY0 + 50);
    expect(index.leaderboard('all', DAY0 + 60)).toEqual([]); // not polled yet
    expect(await t.poll()).toBe(1);
    expect(index.leaderboard('all', DAY0 + 60)[0]).toMatchObject({ wallet: p, rank: 1, profit: 50n * U });
    expect(await t.poll()).toBe(0);
    expect(chain.reads).toBe(1);
  });
  it('works through a backlog in chain order across batches, so streaks come out right', async () => {
    const chain = new FakeChain();
    const index = new GameIndex();
    const p = w();
    for (let i = 0; i < 7; i++) chain.add(withEvent(claimedLog(R[i % 5]! + '', p, i === 3 ? 10n * U : 150n * U, 100n * U, i === 3 ? 0n : 1n * U)), DAY0 + 100 + i);
    const t = new Tailer({ source: chain, parse: eventParser(idl).parse, index, batch: 3 });
    expect(await t.poll()).toBe(3);
    expect(await t.poll()).toBe(3);
    expect(await t.poll()).toBe(1);
    expect(await t.poll()).toBe(0);
    // Rounds 0,1,2 solved, 3 lost, 4,5,6 solved: current streak 3 only if applied in order.
    expect(index.profile(p, DAY0 + 500)).toMatchObject({ played: 5, streak: 3, bestStreak: 3 });
  });
  it('a transaction the RPC cannot return yet is retried, not skipped', async () => {
    const chain = new FakeChain();
    const index = new GameIndex();
    const t = new Tailer({ source: chain, parse: eventParser(idl).parse, index });
    const [a, b] = [w(), w()];
    chain.add(withEvent(claimedLog(R[0]!, a, 150n * U, 100n * U, 1n)), DAY0 + 1, true);
    chain.add(withEvent(claimedLog(R[1]!, b, 150n * U, 100n * U, 1n)), DAY0 + 2);
    expect(await t.poll()).toBe(0);
    expect(index.size()).toBe(0);
    chain.txs[0]!.hidden = false;
    expect(await t.poll()).toBe(2);
    expect(index.size()).toBe(2);
  });
  it('survives a restart: the snapshot keeps the numbers and the place in the chain', async () => {
    const chain = new FakeChain();
    const p = w();
    chain.add(withEvent(claimedLog(R[0]!, p, 150n * U, 100n * U, 1n)), DAY0 + 1);
    const t1 = new Tailer({ source: chain, parse: eventParser(idl).parse, index: new GameIndex() });
    await t1.poll();
    const saved = t1.snapshot();
    chain.add(withEvent(claimedLog(R[1]!, p, 160n * U, 100n * U, 1n)), DAY0 + 2);

    const index2 = new GameIndex();
    const t2 = new Tailer({ source: chain, parse: eventParser(idl).parse, index: index2 });
    t2.restore(saved);
    expect(index2.profile(p, DAY0 + 10)).toMatchObject({ played: 1, profit: 50n * U });
    expect(await t2.poll()).toBe(1);
    expect(index2.profile(p, DAY0 + 10)).toMatchObject({ played: 2, profit: 110n * U });
    expect(chain.reads).toBe(2);
  });
  it('run() keeps going after an error and stops when told', async () => {
    const chain = new FakeChain();
    let failures = 0;
    const real = chain.signaturesAfter.bind(chain);
    chain.signaturesAfter = async (a, l) => {
      if (failures++ < 2) throw new Error('rpc down');
      return real(a, l);
    };
    const errors: string[] = [];
    const t = new Tailer({ source: chain, parse: eventParser(idl).parse, index: new GameIndex() });
    chain.add(withEvent(claimedLog(R[0]!, w(), 150n * U, 100n * U, 1n)), DAY0);
    const h = t.run(5, (e) => errors.push(e.message));
    await new Promise((r) => setTimeout(r, 80));
    h.stop();
    expect(errors.length).toBe(2);
    expect(t.last).toBe('tx0');
  });
});

describe('leaderboard and profile API', () => {
  it('serves rankings, profiles and the lobby, with USDC as readable strings', async () => {
    const index = new GameIndex();
    const [a, b] = [w(), w()];
    index.apply(claim(a, R[0]!, 128_600_000n, 100n * U, 60n * U), at(DAY0 + 10));
    index.apply(claim(b, R[0]!, 40n * U, 100n * U, 0n), at(DAY0 + 11));
    index.apply({ name: 'CaseRevealed', round: R[0]!, case: w(), culprit: 2, outcome: 0 }, at(DAY0 + 9));
    const server = createCaseServer({
      cards: new Map(),
      vault: new Vault('x', Buffer.alloc(32)),
      reader: { fetchCase: async () => null },
      index,
      now: () => DAY0 + 3_600,
      rounds: async () => [
        { round: R[0]!, roundId: 3, state: 'revealed', startTs: DAY0 - 600, endTs: DAY0 - 360, players: 2, winner: null, status: 'finished' },
        { round: R[1]!, roundId: 4, state: 'open', startTs: DAY0 + 3_500, endTs: DAY0 + 3_740, players: 5, winner: null, status: 'live' },
        { round: R[2]!, roundId: 5, state: 'scheduled', startTs: DAY0 + 9_000, endTs: DAY0 + 9_240, players: 0, winner: null, status: 'live' },
      ],
      indexStatus: () => ({ last: 'abc', lastPollAt: DAY0 }),
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const get = async (p: string) => ({ status: (await fetch(base + p)).status, body: await (await fetch(base + p)).json() as any });

    const lb = await get('/leaderboard?period=all');
    expect(lb.body.rows.map((r: any) => [r.wallet, r.rank, r.profit, r.solved])).toEqual([[a, 1, '28.60', 1], [b, 2, '-60.00', 0]]);
    expect((await get('/leaderboard?period=daily')).body.rows).toHaveLength(2);
    expect((await get(`/leaderboard?limit=1`)).body.rows).toHaveLength(1);

    const prof = await get(`/profile/${a}`);
    expect(prof.body).toMatchObject({ wallet: a, profit: '28.60', solved: 1, rank: 1 });
    expect(prof.body.recent[0]).toMatchObject({ profit: '28.60', solved: true });
    expect((await get(`/profile/${w()}`)).status).toBe(404);
    expect((await get('/profile/not-a-wallet')).status).toBe(404);

    const lobby = await get('/rounds');
    // The server decides live and upcoming from the clock, and adds the winner the indexer saw.
    expect(lobby.body.rounds.map((r: any) => [r.roundId, r.status, r.winner])).toEqual([[3, 'finished', 2], [4, 'live', null], [5, 'upcoming', null]]);
    expect((await get('/index/status')).body).toMatchObject({ last: 'abc', players: 2 });
    await new Promise((r) => server.close(r));
  });
});
