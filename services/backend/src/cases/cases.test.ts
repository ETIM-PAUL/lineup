import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { approve, type CaseFile } from '@lineup/case-generator';
import { caseIdFromString, clueCommit } from '@lineup/shared/commit';
import { describe, expect, it, vi } from 'vitest';
import { FakeChain, START } from '../keeper/fake-chain';
import { runKeeper } from '../keeper/keeper';
import { auditReleased, buildBundle, verifyBundle } from './bundle';
import { releaseSecrets } from './release';
import { sealApprovedCase, type CaseAdmin, type OnchainCase } from './sealing';
import { createCaseServer, publicCard } from './server';
import { Vault } from './vault';

const CASES = resolve(__dirname, '../../../../packages/case-generator/cases');
// The shipped files may or may not have been signed off by a reviewer, so tests always start from an unapproved copy.
const raw = (id: string) => {
  const c = JSON.parse(readFileSync(join(CASES, `${id}.json`), 'utf8')) as CaseFile;
  return { ...c, meta: { ...c.meta, status: 'solved' as const, reviewed_by: null, reviewed_hash: null } };
};
const approved = (id = 'lineup-010') => approve(raw(id), 'Reviewer R');
const KEY = Buffer.alloc(32, 7);
const freshVault = (key = KEY) => new Vault(mkdtempSync(join(tmpdir(), 'vault-')), key);

/** Stands in for the chain: remembers what create_case stored. */
class FakeAdmin implements CaseAdmin {
  store = new Map<string, OnchainCase>();
  calls = 0;
  failNext = 0;
  onCreate: () => void = () => {};
  async fetchCase(id: Uint8Array) {
    return this.store.get(Buffer.from(id).toString('hex')) ?? null;
  }
  async createCase(id: Uint8Array, culprit: Uint8Array, clues: Uint8Array[]) {
    this.calls++;
    this.onCreate();
    if (this.failNext-- > 0) throw new Error('rpc down');
    this.store.set(Buffer.from(id).toString('hex'), { culpritCommit: culprit, clueCommits: clues, status: 'available' });
  }
}

describe('vault', () => {
  const put = (v: Vault) =>
    v.put('lineup-010', {
      culprit: 2,
      culpritSalt: Buffer.alloc(32, 1),
      clues: Array.from({ length: 8 }, (_, i) => ({ text: `secret clue number ${i} about the muddy boot`, salt: Buffer.alloc(32, 10 + i) })),
      solution: { explanation: 'because of the boot', clueNotes: Array(8).fill('n'), attributes: [] },
    });
  it('round-trips each item', () => {
    const v = freshVault();
    put(v);
    expect(v.clue('lineup-010', 3)).toEqual({ text: 'secret clue number 3 about the muddy boot', salt: Buffer.alloc(32, 13) });
    expect(v.culprit('lineup-010')).toEqual({ culprit: 2, salt: Buffer.alloc(32, 1) });
    expect(v.solution('lineup-010').explanation).toBe('because of the boot');
  });
  it('stores no plaintext: no clue text, no salt, no explanation in the file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'vault-'));
    const v = new Vault(dir, KEY);
    put(v);
    const file = readFileSync(join(dir, 'lineup-010.vault.json'), 'utf8');
    expect(file).not.toMatch(/muddy boot|because of the boot/);
    expect(file).not.toContain(Buffer.alloc(32, 10).toString('base64'));
    expect(file).not.toContain(Buffer.alloc(32, 1).toString('hex'));
  });
  it('fails with the wrong key and when an item is moved to another slot', () => {
    const dir = mkdtempSync(join(tmpdir(), 'vault-'));
    put(new Vault(dir, KEY));
    expect(() => new Vault(dir, Buffer.alloc(32, 8)).clue('lineup-010', 0)).toThrow(/failed to decrypt/);
    const p = join(dir, 'lineup-010.vault.json');
    const f = JSON.parse(readFileSync(p, 'utf8'));
    f.items.clue1 = f.items.clue0; // swap: valid ciphertext, wrong place
    writeFileSync(p, JSON.stringify(f));
    const v = new Vault(dir, KEY);
    expect(() => v.clue('lineup-010', 1)).toThrow(/failed to decrypt/);
    expect(v.clue('lineup-010', 0).text).toMatch(/number 0/);
  });
  it('refuses a second put (new salts would change the commitments), bad ids and short keys', () => {
    const v = freshVault();
    put(v);
    expect(() => put(v)).toThrow(/already in the vault/);
    expect(() => v.clue('../etc/passwd', 0)).toThrow(/bad case id/);
    expect(() => new Vault('x', Buffer.alloc(16))).toThrow(/32 bytes/);
  });
});

describe('time-gated secrets', () => {
  it('does not open the vault for a clue before it is due, or the culprit before the close', async () => {
    const v = freshVault();
    await sealApprovedCase(approved(), { vault: v, admin: new FakeAdmin() });
    const spy = vi.spyOn(v, 'clue');
    const culpritSpy = vi.spyOn(v, 'culprit');
    let t = START - 5;
    let closed = false;
    const s = releaseSecrets(v, { caseId: 'lineup-010', startTs: START, intervalSecs: 30, now: () => t, roundIsClosed: async () => closed });
    await expect(s.clue(0)).rejects.toThrow(/not due/);
    t = START + 29;
    await expect(s.clue(1)).rejects.toThrow(/not due/);
    expect(spy).not.toHaveBeenCalled();
    t = START + 30;
    expect((await s.clue(1)).text.length).toBeGreaterThan(5);
    await expect(s.clue(2)).rejects.toThrow(/not due/);
    await expect(s.culprit()).rejects.toThrow(/closed/);
    expect(culpritSpy).not.toHaveBeenCalled();
    closed = true;
    expect((await s.culprit()).culprit).toBe(approved().culprit);
  });
});

describe('sealing', () => {
  it('writes the vault BEFORE create_case, and the chain gets the hashes of the vault\'s secrets', async () => {
    const v = freshVault();
    const admin = new FakeAdmin();
    admin.onCreate = () => expect(v.has('lineup-010')).toBe(true);
    expect(await sealApprovedCase(approved(), { vault: v, admin })).toBe('created');
    const on = (await admin.fetchCase(caseIdFromString('lineup-010')))!;
    const s = v.clue('lineup-010', 4);
    expect(Buffer.from(on.clueCommits[4]!)).toEqual(clueCommit(caseIdFromString('lineup-010'), 4, s.salt, s.text));
  });
  it('is idempotent, and a retry after a failed transaction makes the same commitments (no new salts)', async () => {
    const v = freshVault();
    const admin = new FakeAdmin();
    admin.failNext = 1;
    const seen: string[] = [];
    admin.onCreate = () => void 0;
    const orig = admin.createCase.bind(admin);
    admin.createCase = async (id, c, cl) => {
      seen.push(Buffer.concat([c, ...cl]).toString('hex'));
      return orig(id, c, cl);
    };
    await expect(sealApprovedCase(approved(), { vault: v, admin })).rejects.toThrow(/rpc down/);
    expect(await sealApprovedCase(approved(), { vault: v, admin })).toBe('created');
    expect(seen[0]).toBe(seen[1]);
    expect(await sealApprovedCase(approved(), { vault: v, admin })).toBe('already-sealed');
    expect(admin.calls).toBe(2);
  });
  it('refuses a case that is not approved or was edited after approval, and touches nothing', async () => {
    const v = freshVault();
    const admin = new FakeAdmin();
    await expect(sealApprovedCase(raw('lineup-010'), { vault: v, admin })).rejects.toThrow(/not approved/);
    const edited = approved();
    edited.clues[3]!.text += ' extra';
    await expect(sealApprovedCase(edited, { vault: v, admin })).rejects.toThrow(/edited after approval/);
    expect(v.has('lineup-010')).toBe(false);
    expect(admin.calls).toBe(0);
  });
  it('refuses to go on when the chain holds different commitments than the vault', async () => {
    const v = freshVault();
    const admin = new FakeAdmin();
    admin.store.set(Buffer.from(caseIdFromString('lineup-010')).toString('hex'), {
      culpritCommit: Buffer.alloc(32, 9),
      clueCommits: Array.from({ length: 8 }, () => Buffer.alloc(32, 9)),
      status: 'available',
    });
    await expect(sealApprovedCase(approved(), { vault: v, admin })).rejects.toThrow(/differ from the vault/);
  });
});

describe('reveal bundle and release audit', () => {
  it('verifies against the chain, and any tampering is found', async () => {
    const v = freshVault();
    const admin = new FakeAdmin();
    await sealApprovedCase(approved(), { vault: v, admin });
    const on = (await admin.fetchCase(caseIdFromString('lineup-010')))!;
    const b = buildBundle(v, 'lineup-010');
    expect(verifyBundle(b, on)).toEqual([]);
    const t1 = structuredClone(b);
    t1.clues[5]!.text += '!';
    expect(verifyBundle(t1, on)).toEqual(['clue 5 does not match its commitment']);
    const t2 = structuredClone(b);
    t2.culprit = (t2.culprit + 1) % 4;
    expect(verifyBundle(t2, on)).toEqual(['culprit does not match its commitment']);
    const t3 = structuredClone(b);
    t3.clues[0]!.salt = '00'.repeat(32);
    expect(verifyBundle(t3, on)[0]).toMatch(/clue 0/);
  });
  it('flags a clue shown on the Market that is not the sealed text', async () => {
    const v = freshVault();
    const admin = new FakeAdmin();
    const c = approved();
    await sealApprovedCase(c, { vault: v, admin });
    const on = (await admin.fetchCase(caseIdFromString('lineup-010')))!;
    const shown = [c.clues[0]!.text, c.clues[1]!.text, null, null, null, null, null, null];
    expect(auditReleased(v, 'lineup-010', on, shown)).toEqual([]);
    shown[1] = 'A different clue entirely.';
    expect(auditReleased(v, 'lineup-010', on, shown)).toEqual(['clue 1 shown on the Market does not match its onchain hash']);
  });
});

describe('public service', () => {
  it('the public card is a whitelist: no attributes, rules, clue text, culprit or solution', () => {
    const c = raw('lineup-010');
    const json = JSON.stringify(publicCard(c));
    for (const secret of [c.clues[2]!.text, c.solution.explanation, 'attributes', 'rule', 'clue_notes', 'culprit']) {
      expect(json, secret).not.toContain(secret);
    }
    expect(JSON.parse(json).suspects).toHaveLength(4);
  });

  async function serve(admin: FakeAdmin, v: Vault) {
    const c = approved();
    const server = createCaseServer({ cards: new Map([[c.case_id, publicCard(c)]]), vault: v, reader: admin });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    return { base, close: () => new Promise((r) => server.close(r)), c };
  }

  it('serves the card with commitments, holds the answer until the reveal, then serves a verified bundle', async () => {
    const v = freshVault();
    const admin = new FakeAdmin();
    const { base, close, c } = await serve(admin, v);
    expect((await fetch(`${base}/cases/lineup-010`)).status).toBe(404); // not sealed yet
    await sealApprovedCase(c, { vault: v, admin });

    const card = (await (await fetch(`${base}/cases/lineup-010`)).json()) as { commitments: { clues: string[] } };
    expect(card.commitments.clues).toHaveLength(8);
    expect(JSON.stringify(card)).not.toContain(c.clues[3]!.text);

    const early = await fetch(`${base}/cases/lineup-010/reveal`);
    expect(early.status).toBe(403);
    expect(await early.text()).not.toContain(c.solution.explanation);

    const key = Buffer.from(caseIdFromString('lineup-010')).toString('hex');
    admin.store.get(key)!.status = 'revealed';
    const ok = await fetch(`${base}/cases/lineup-010/reveal`);
    expect(ok.status).toBe(200);
    const bundle = (await ok.json()) as { culprit: number; clues: { text: string }[] };
    expect(bundle.culprit).toBe(c.culprit);
    expect(bundle.clues[0]!.text).toBe(c.clues[0]!.text);

    // If the chain's commitments ever differ, the service refuses to publish a "solution".
    admin.store.get(key)!.clueCommits[2] = Buffer.alloc(32, 1);
    expect((await fetch(`${base}/cases/lineup-010/reveal`)).status).toBe(500);

    // The web app looks a case up by the hash it finds in the Market.
    const hash = Buffer.from(caseIdFromString('lineup-010')).toString('hex');
    const byHash = await fetch(`${base}/cases/by-hash/${hash}`);
    expect(byHash.status).toBe(200);
    expect(JSON.stringify(await byHash.json())).not.toContain(c.clues[3]!.text);
    expect((await fetch(`${base}/cases/by-hash/${'0'.repeat(32)}`)).status).toBe(404);

    expect((await fetch(`${base}/cases/lineup-999`)).status).toBe(404);
    expect((await fetch(`${base}/cases/lineup-010`, { method: 'POST' })).status).toBe(405);
    await close();
  });
});

describe('faucet route and CORS', () => {
  it('serves POST /faucet only when configured, sends CORS headers when asked, and caps the body', async () => {
    const v = freshVault();
    const calls: unknown[] = [];
    const server = createCaseServer({
      cards: new Map(),
      vault: v,
      reader: new FakeAdmin(),
      faucet: async (b) => (calls.push(b), { status: 200, body: { ok: true } }),
      allowOrigin: 'https://play.example',
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const post = (body: string) => fetch(`${base}/faucet`, { method: 'POST', body, headers: { 'content-type': 'application/json' } });
    const ok = await post(JSON.stringify({ wallet: 'w' }));
    expect(ok.status).toBe(200);
    expect(ok.headers.get('access-control-allow-origin')).toBe('https://play.example');
    expect(calls).toEqual([{ wallet: 'w' }]);
    expect((await post('not json')).status).toBe(400);
    expect((await post('x'.repeat(5_000))).status).toBe(413);
    const pre = await fetch(`${base}/faucet`, { method: 'OPTIONS' });
    expect(pre.status).toBe(204);
    expect(pre.headers.get('access-control-allow-methods')).toMatch(/POST/);
    await new Promise((r) => server.close(r));

    const bare = createCaseServer({ cards: new Map(), vault: v, reader: new FakeAdmin() });
    await new Promise<void>((r) => bare.listen(0, '127.0.0.1', r));
    const b2 = `http://127.0.0.1:${(bare.address() as AddressInfo).port}`;
    const r = await fetch(`${b2}/faucet`, { method: 'POST', body: '{}' });
    expect(r.status).toBe(405); // no faucet on a server that was not given one
    expect(r.headers.get('access-control-allow-origin')).toBeNull();
    await new Promise((x) => bare.close(x));
  });
});

describe('a whole round: sealed, then released on time and matching the chain', () => {
  it('the keeper releases every clue from the vault when due, each matching its sealed hash', async () => {
    const v = freshVault();
    const admin = new FakeAdmin();
    const c = approved();
    await sealApprovedCase(c, { vault: v, admin });
    const on = (await admin.fetchCase(caseIdFromString('lineup-010')))!;
    const chain = new FakeChain(2);
    const released: { index: number; at: number; text: string }[] = [];
    chain.onRelease = (index, secret) => {
      if (secret?.kind !== 'clue') throw new Error('no clue');
      // What the program does: hash the text with the salt and compare with the sealed commitment.
      const want = clueCommit(caseIdFromString('lineup-010'), index, secret.salt, secret.text);
      if (Buffer.compare(want, Buffer.from(on.clueCommits[index]!)) !== 0) throw new Error('program rejects: hash mismatch');
      released.push({ index, at: chain.t, text: secret.text });
    };
    const secrets = releaseSecrets(v, {
      caseId: 'lineup-010',
      startTs: START,
      intervalSecs: 30,
      now: chain.now,
      roundIsClosed: async () => chain.status === 'closed' || chain.status === 'revealed',
    });
    const report = await runKeeper({ chain, secrets, now: chain.now, sleep: (ms) => chain.sleep(ms), pollMs: 1_000 });
    expect(report.reason).toMatch(/every position is back/);
    expect(released.map((r) => r.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    released.forEach((r) => {
      expect(r.text).toBe(c.clues[r.index]!.text);
      expect(r.at).toBeGreaterThanOrEqual(START + r.index * 30);
      expect(r.at).toBeLessThanOrEqual(START + r.index * 30 + 5);
    });
    expect(chain.status).toBe('revealed');
  });

  it('limits requests per address, shares one rounds scan between callers, and passes the caller to the faucet', async () => {
    const v = freshVault();
    const c = approved();
    let scans = 0;
    const seen: (string | undefined)[] = [];
    const server = createCaseServer({
      cards: new Map([[c.case_id, publicCard(c)]]),
      vault: v,
      reader: new FakeAdmin(),
      maxPerMinute: 6,
      rounds: async () => (scans++, []),
      faucet: async (_b, ip) => (seen.push(ip), { status: 200, body: { ok: true } }),
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    await fetch(`${base}/rounds`);
    await fetch(`${base}/rounds`);
    expect(scans).toBe(1); // second call came from the cache
    await fetch(`${base}/faucet`, { method: 'POST', body: JSON.stringify({ wallet: 'x' }) });
    expect(seen[0]).toMatch(/127\.0\.0\.1/);
    // X-Forwarded-For is ignored unless the operator says there is a proxy.
    await fetch(`${base}/faucet`, { method: 'POST', body: '{}', headers: { 'x-forwarded-for': '6.6.6.6' } });
    expect(seen[1]).not.toBe('6.6.6.6');

    for (let i = 0; i < 3; i++) await fetch(`${base}/health`);
    const limited = await fetch(`${base}/health`);
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBe('60');
    await new Promise((r) => server.close(r));
  });
});
