import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Connection, Keypair, PublicKey } from '@solana/web3.js';
import { describe, expect, it } from 'vitest';
import { SolanaCaseAdmin } from '@lineup/backend';
import { pdas } from '@lineup/shared/accounts';
import { ROOT } from './common';

const idlPath = resolve(ROOT, 'target/idl/lineup.json');

describe.skipIf(!existsSync(idlPath))('case service instructions (offline, against target/idl)', () => {
  it('create_case carries the 9 hashes and names the case, pool and config accounts', async () => {
    const idl = JSON.parse(readFileSync(idlPath, 'utf8'));
    const admin = Keypair.generate();
    const svc = new SolanaCaseAdmin({ idl, connection: new Connection('http://127.0.0.1:1'), admin });
    const id16 = Uint8Array.from({ length: 16 }, (_, i) => i + 1);
    const culprit = new Uint8Array(32).fill(1);
    const clues = Array.from({ length: 8 }, (_, i) => new Uint8Array(32).fill(i + 2));
    const ix = await svc.createCaseIx(id16, culprit, clues);
    const P = pdas(new PublicKey(idl.address));
    const disc = Buffer.from(idl.instructions.find((i: { name: string }) => i.name === 'create_case').discriminator);
    expect(ix.data.subarray(0, 8)).toEqual(disc);
    expect(ix.data.length).toBe(8 + 16 + 32 + 8 * 32);
    const keys = ix.keys.map((k: { pubkey: PublicKey }) => k.pubkey.toBase58());
    expect(keys).toContain(P.case(id16)[0].toBase58());
    expect(keys).toContain(P.pool()[0].toBase58());
    expect(keys).toContain(P.config()[0].toBase58());
    expect(ix.keys[0]!.isSigner).toBe(true);
  });
});

describe.skipIf(!existsSync(idlPath))('collection instruction (offline, against target/idl)', () => {
  it('init_collection names the admin, the collection, its authority PDA and the Core program', async () => {
    const { initCollectionIx } = await import('./init-collection');
    const idl = JSON.parse(readFileSync(idlPath, 'utf8'));
    const admin = Keypair.generate().publicKey;
    const collection = Keypair.generate().publicKey;
    const ix = await initCollectionIx(idl, admin, collection, 'https://lineup.test');
    const P = pdas(new PublicKey(idl.address));
    const keys = ix.keys.map((k: { pubkey: PublicKey }) => k.pubkey.toBase58());
    for (const want of [admin, collection, P.collection()[0], P.collectionAuthority()[0], P.config()[0]]) expect(keys).toContain(want.toBase58());
    expect(keys).toContain('CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d');
    expect(ix.keys.filter((k: { isSigner: boolean }) => k.isSigner).map((k: { pubkey: PublicKey }) => k.pubkey.toBase58()).sort()).toEqual([admin.toBase58(), collection.toBase58()].sort());
    expect(ix.data.toString()).toContain('https://lineup.test/collectibles');
  });
});
