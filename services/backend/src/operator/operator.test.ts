import { mkdtempSync, readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { approve, poolErrors, type CaseFile } from '@lineup/case-generator';
import { caseIdFromString } from '@lineup/shared/commit';
import { describe, expect, it } from 'vitest';
import type { RoundInfo } from '../indexer/solana';
import type { Secrets } from '../keeper/keeper';
import type { OnchainCase } from '../cases/sealing';
import { Vault } from '../cases/vault';
import { checkPool, hostOk, originOk, tokenOk } from './guards';
import { createOperatorServer } from './server';
import { OperatorError, OperatorService, drawnSecrets, type ChainStatus, type OperatorChain } from './service';

const CASES = resolve(__dirname, '../../../../packages/case-generator/cases');
const load = (id: string) => approve(JSON.parse(readFileSync(join(CASES, `${id}.json`), 'utf8')) as CaseFile, 'Reviewer R');
const hex = (id: Uint8Array) => Buffer.from(id).toString('hex');
const freshVault = () => new Vault(mkdtempSync(join(tmpdir(), 'op-vault-')), Buffer.alloc(32, 9));

/** Stands in for Solana: the pool, the bond, one round at a time, and a "draw" the test triggers. */
class FakeOp implements OperatorChain {
  store = new Map<string, OnchainCase>();
  pool: Uint8Array[] = [];
  paused = false;
  bond: ChainStatus['bond'] = { perRoundMicro: '10000000', reservedMicro: '0', vaultMicro: '20000000' };
  created: number[] = [];
  drawn: Uint8Array | null = null;
  closed = false;
  keeperGate: (s: Secrets) => Promise<string> = async () => 'revealed';
  slowCreate: Promise<void> | null = null;

  async fetchCase(id: Uint8Array) {
    return this.store.get(hex(id)) ?? null;
  }
  async createCase(id: Uint8Array, culprit: Uint8Array, clues: Uint8Array[]) {
    this.store.set(hex(id), { culpritCommit: culprit, clueCommits: clues, status: 'available' });
    this.pool.push(id);
  }
  async status(): Promise<ChainStatus> {
    return { cluster: 'devnet', admin: 'Admin', sol: 5, paused: this.paused, nextRoundId: this.created.length + 1, treasuryMicro: '0', bond: this.bond };
  }
  async readPool() {
    return this.pool;
  }
  async rounds(): Promise<RoundInfo[]> {
    return this.created.map((roundId) => ({ round: `R${roundId}`, roundId, state: 'scheduled', startTs: 1_000_000, endTs: 1_000_240, players: 0, winner: null, status: 'upcoming' as const }));
  }
  async createRound() {
    await this.slowCreate;
    this.created.push(this.created.length + 1);
    return { roundId: this.created.length };
  }
  async roundCase() {
    return this.drawn;
  }
  async roundClosed() {
    return this.closed;
  }
  async fundBond() {}
  async setPaused(p: boolean) {
    this.paused = p;
  }
  runKeeper(o: { secrets: Secrets }) {
    return this.keeperGate(o.secrets);
  }
}

const setup = (cases = [load('lineup-010'), load('lineup-009')]) => {
  const chain = new FakeOp();
  const vault = freshVault();
  const service = new OperatorService({ chain, vault, cases, now: () => 1_000_100 });
  return { chain, vault, service, cases };
};
const settle = () => new Promise((r) => setTimeout(r, 10));

describe('guards', () => {
  it('accepts only the exact bearer token', () => {
    expect(tokenOk('abc', 'Bearer abc')).toBe(true);
    expect(tokenOk('abc', 'Bearer abd')).toBe(false);
    expect(tokenOk('abc', 'Bearer abcd')).toBe(false);
    expect(tokenOk('abc', 'abc')).toBe(false);
    expect(tokenOk('abc', undefined)).toBe(false);
  });
  it('allows only listed origins, and requests with none', () => {
    expect(originOk('http://localhost:3000', ['http://localhost:3000'])).toBe(true);
    expect(originOk('https://evil.example', ['http://localhost:3000'])).toBe(false);
    expect(originOk(undefined, [])).toBe(true);
  });
  it('rejects a Host that is not the loopback address (DNS rebinding)', () => {
    expect(hostOk('127.0.0.1:8788', 8788)).toBe(true);
    expect(hostOk('localhost:8788', 8788)).toBe(true);
    expect(hostOk('evil.example:8788', 8788)).toBe(false);
    expect(hostOk('127.0.0.1:9', 8788)).toBe(false);
    expect(hostOk(undefined, 8788)).toBe(false);
  });
  it('flags an empty pool, a stranger case and a case missing from the vault', () => {
    const known = new Map([['aa'.repeat(16), { caseId: 'lineup-001', inVault: true }], ['bb'.repeat(16), { caseId: 'lineup-002', inVault: false }]]);
    expect(checkPool([], known).problems[0]).toMatch(/empty/);
    expect(checkPool([Buffer.alloc(16, 0xcc)], known)).toMatchObject({ ok: false, problems: [], orphans: ['cc'.repeat(16)] });
    expect(checkPool([Buffer.alloc(16, 0xbb)], known).problems[0]).toMatch(/lineup-002.*vault/);
    expect(checkPool([Buffer.alloc(16, 0xaa)], known)).toEqual({ ok: true, problems: [], orphans: [] });
  });
});

describe('sealing', () => {
  it('seals each approved case once and puts it in the pool', async () => {
    const { service, chain, vault } = setup();
    expect((await service.seal()).map((r) => r.result)).toEqual(['created', 'created']);
    expect(chain.pool).toHaveLength(2);
    expect(vault.has('lineup-010')).toBe(true);
    expect((await service.seal()).map((r) => r.result)).toEqual(['already-sealed', 'already-sealed']);
    expect(chain.pool).toHaveLength(2);
  });
  it('skips a case that is not approved', async () => {
    const c = JSON.parse(readFileSync(join(CASES, 'lineup-010.json'), 'utf8')) as CaseFile;
    const draft: CaseFile = { ...c, meta: { ...c.meta, status: 'solved', reviewed_by: null, reviewed_hash: null } }; // not signed off by a reviewer
    expect(poolErrors(draft).length).toBeGreaterThan(0);
    const { service, chain } = setup([draft]);
    expect(() => service.seal()).toThrow(/pnpm cases approve/);
    expect(chain.pool).toHaveLength(0);
    expect((await service.status()).cases[0]).toMatchObject({ sealed: false, blocker: expect.stringMatching(/not approved/) });
  });
});

describe('creating a round', () => {
  it('refuses with an empty pool', async () => {
    const { service } = setup();
    await expect(service.createRound()).rejects.toThrow(/pool is empty/);
  });
  it('asks before running with a case it cannot reveal, and runs if told to', async () => {
    const { service, chain } = setup();
    await service.seal();
    chain.pool.push(Buffer.alloc(16, 0xee));
    await expect(service.createRound()).rejects.toThrow(/Accept that risk/);
    expect(chain.created).toEqual([]);
    expect(await service.createRound(240, { acceptOrphans: true })).toEqual({ roundId: 1 });
  });
  it('never runs when a pooled case has no secrets in the vault, even if orphans are accepted', async () => {
    const { service, chain, cases } = setup();
    chain.pool.push(caseIdFromString(cases[0]!.case_id)); // on chain, but this vault never sealed it
    await expect(service.createRound(240, { acceptOrphans: true })).rejects.toThrow(/secrets are not in this vault/);
  });
  it('refuses when the program is paused', async () => {
    const { service, chain } = setup();
    await service.seal();
    await service.setPaused(true);
    expect(chain.paused).toBe(true);
    await expect(service.createRound()).rejects.toThrow(/paused/);
  });
  it('refuses when the bond is short, and says by how much', async () => {
    const { service, chain } = setup();
    await service.seal();
    chain.bond = { perRoundMicro: '10000000', reservedMicro: '15000000', vaultMicro: '20000000' };
    await expect(service.createRound()).rejects.toThrow(/5 USDC short/);
  });
  it('rejects a start time outside the allowed range', () => {
    const { service } = setup();
    expect(() => service.createRound(30)).toThrow(OperatorError);
    expect(() => service.createRound(10_000)).toThrow(/120 to 3600/);
    expect(() => service.createRound(1.5)).toThrow(OperatorError);
  });
  it('creates the round and runs the keeper to the end', async () => {
    const { service } = setup();
    await service.seal();
    expect(await service.createRound(240)).toEqual({ roundId: 1 });
    await settle();
    const s = await service.status();
    expect(s.keepers[0]).toMatchObject({ roundId: 1, state: 'done', reason: 'revealed' });
    expect(s.pool.ok).toBe(true);
  });
  it('refuses a second action while one is running', async () => {
    const { service, chain } = setup();
    await service.seal();
    let release!: () => void;
    chain.slowCreate = new Promise((r) => (release = r));
    const first = service.createRound(240);
    await expect(service.createRound(240)).rejects.toMatchObject({ status: 409 });
    await expect(service.seal()).rejects.toMatchObject({ status: 409 });
    release();
    await first;
  });
});

describe('the keeper finds its case after the draw', () => {
  it('has no secrets before the draw, then serves the drawn case', async () => {
    const { service, chain, cases } = setup();
    await service.seal();
    let secrets!: Secrets;
    chain.keeperGate = async (s) => {
      secrets = s;
      return 'ok';
    };
    await service.createRound(240);
    await settle();
    await expect(secrets.clue(0)).rejects.toThrow(/not drawn yet/);
    const drawn = cases[1]!;
    chain.drawn = caseIdFromString(drawn.case_id);
    const clue = await secrets.clue(0);
    expect(clue.text).toBe(drawn.clues[0]!.text);
  });
  it('refuses clues that are not due yet, and the culprit before the close', async () => {
    const { vault, cases } = setup();
    const c = cases[0]!;
    // seal into the vault via the service path
    const { service } = setup([c]);
    void service;
    const chain = new FakeOp();
    const svc = new OperatorService({ chain, vault, cases: [c], now: () => 1_000_100 });
    await svc.seal();
    chain.drawn = caseIdFromString(c.case_id);
    const secrets = drawnSecrets({ vault, resolveCase: async () => c.case_id, startTs: 1_000_000, now: () => 1_000_100, roundIsClosed: () => chain.roundClosed() });
    expect((await secrets.clue(3)).text).toBe(c.clues[3]!.text); // due at +90 s
    await expect(secrets.clue(4)).rejects.toThrow(/not due/); // due at +120 s
    await expect(secrets.culprit()).rejects.toThrow(/closed/);
    chain.closed = true;
    expect((await secrets.culprit()).culprit).toBe(c.culprit);
  });
  it('fails clearly when the drawn case is not one the operator holds', async () => {
    const { service, chain } = setup();
    await service.seal();
    let secrets!: Secrets;
    chain.keeperGate = async (s) => {
      secrets = s;
      return 'ok';
    };
    await service.createRound(240);
    await settle();
    chain.drawn = Buffer.alloc(16, 0x42);
    await expect(secrets.clue(0)).rejects.toThrow(/refund-round/);
  });
});

describe('http', () => {
  const TOKEN = 'secret-token';
  const start = async () => {
    const { service } = setup();
    // Listen on a free port first so the server can be told its own port for the Host check.
    const probe = createOperatorServer({ service, token: TOKEN, port: 0, allowedOrigins: [] });
    await new Promise<void>((r) => probe.listen(0, '127.0.0.1', r));
    const port = (probe.address() as AddressInfo).port;
    await new Promise((r) => probe.close(r));
    const server = createOperatorServer({ service, token: TOKEN, port, allowedOrigins: ['http://localhost:3000'] });
    await new Promise<void>((r) => server.listen(port, '127.0.0.1', r));
    const call = (path: string, init: RequestInit = {}) => fetch(`http://127.0.0.1:${port}${path}`, init);
    return { server, call, port };
  };
  const auth = { authorization: `Bearer ${TOKEN}` };

  it('needs the token, an allowed origin and a loopback host', async () => {
    const { server, call } = await start();
    try {
      expect((await call('/status')).status).toBe(401);
      expect((await call('/status', { headers: { authorization: 'Bearer wrong' } })).status).toBe(401);
      const evil = await call('/status', { headers: { ...auth, origin: 'https://evil.example' } });
      expect(evil.status).toBe(403);
      expect(evil.headers.get('access-control-allow-origin')).toBeNull();
      const ok = await call('/status', { headers: { ...auth, origin: 'http://localhost:3000' } });
      expect(ok.status).toBe(200);
      expect(ok.headers.get('access-control-allow-origin')).toBe('http://localhost:3000');
      expect(((await ok.json()) as { admin: string }).admin).toBe('Admin');
    } finally {
      server.close();
    }
  });
  it('seals, creates a round and reports problems as plain errors', async () => {
    const { server, call } = await start();
    const post = (path: string, body: unknown) => call(path, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    try {
      const early = await post('/rounds', {});
      expect(early.status).toBe(409);
      expect(((await early.json()) as { error: string }).error).toMatch(/pool is empty/);
      expect((await post('/seal', {})).status).toBe(200);
      expect(await (await post('/rounds', { startInSecs: 240 })).json()).toEqual({ roundId: 1 });
      expect((await post('/rounds', { startInSecs: 5 })).status).toBe(400);
      expect((await post('/bond/fund', { usdc: -3 })).status).toBe(400);
      expect((await post('/pause', { paused: 'yes' })).status).toBe(400);
      expect((await post('/rounds/99/keeper', {})).status).toBe(404);
      expect((await call('/rounds', { method: 'POST', headers: auth, body: 'x'.repeat(5000) })).status).toBe(413);
    } finally {
      server.close();
    }
  });
});
