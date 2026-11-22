import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Connection, Keypair, PublicKey, type TransactionInstruction } from '@solana/web3.js';
import { describe, expect, it } from 'vitest';
import { SolanaChain, VRF_DEFAULT_QUEUE, VRF_PROGRAM } from '@lineup/backend';
import { pdas } from '@lineup/shared/accounts';
import { ROOT } from './common';

const idlPath = resolve(ROOT, 'target/idl/lineup.json');

/**
 * Builds every instruction the keeper sends against the real IDL, with no network. A wrong account name,
 * a missing account or a bad argument throws here instead of mid-round on devnet.
 */
describe.skipIf(!existsSync(idlPath))('keeper instructions (offline, against target/idl)', () => {
  const idl = JSON.parse(readFileSync(idlPath, 'utf8'));
  const keeper = Keypair.generate();
  const roundId = 5n;
  const chain = new SolanaChain({
    idl,
    base: new Connection('http://127.0.0.1:1'),
    er: new Connection('http://127.0.0.1:1'),
    keeper,
    roundId,
  });
  const programId = new PublicKey(idl.address);
  const P = pdas(programId);
  const round = P.round(roundId)[0];
  const caseId = Uint8Array.from({ length: 16 }, (_, i) => i + 1);

  const sent: { layer: 'base' | 'er'; ixs: TransactionInstruction[] }[] = [];
  const c = chain as any;
  c.sendBase = async (ixs: TransactionInstruction[]) => void sent.push({ layer: 'base', ixs });
  c.sendEr = async (ixs: TransactionInstruction[]) => void sent.push({ layer: 'er', ixs });
  c.baseProg.account.draw.fetch = async () => ({ caseId: Array.from(caseId) });
  c.baseProg.account.round.fetch = async () => ({ case: P.case(caseId)[0] });

  const disc = (name: string) => Buffer.from(idl.instructions.find((i: any) => i.name === name).discriminator);
  const run = async (a: Parameters<SolanaChain['exec']>[0], s?: Parameters<SolanaChain['exec']>[1]) => {
    sent.length = 0;
    await chain.exec(a, s);
    return sent;
  };
  const keys = (ix: TransactionInstruction) => ix.keys.map((k) => k.pubkey.toBase58());

  it('request_case_draw names the VRF program, the default queue and the round-scoped Draw', async () => {
    const { layer, ixs } = (await run({ kind: 'request_draw' }))[0]!;
    expect(layer).toBe('base');
    expect(ixs[0]!.data.subarray(0, 8)).toEqual(disc('request_case_draw'));
    const k = keys(ixs[0]!);
    expect(k).toContain(VRF_DEFAULT_QUEUE.toBase58());
    expect(k).toContain(VRF_PROGRAM.toBase58());
    expect(k).toContain(P.draw(round)[0].toBase58());
    expect(k).toContain(P.pool()[0].toBase58());
    expect(ixs[0]!.keys[0]!.isSigner).toBe(true);
  });

  it('open_round uses the case the Draw names', async () => {
    const { ixs } = (await run({ kind: 'open_round' }))[0]!;
    expect(ixs[0]!.data.subarray(0, 8)).toEqual(disc('open_round'));
    expect(keys(ixs[0]!)).toContain(P.case(caseId)[0].toBase58());
    expect(keys(ixs[0]!)).toContain(P.market(round)[0].toBase58());
  });

  it('delegate_market, finalize_close and reveal build on the base layer', async () => {
    expect((await run({ kind: 'delegate_market' }))[0]!.layer).toBe('base');
    expect((await run({ kind: 'finalize_close' }))[0]!.layer).toBe('base');
    const { ixs } = (await run({ kind: 'reveal' }, { kind: 'culprit', culprit: 2, salt: new Uint8Array(32).fill(7) }))[0]!;
    expect(ixs[0]!.data.subarray(0, 8)).toEqual(disc('reveal'));
    expect(ixs[0]!.data[8]).toBe(2);
    expect(keys(ixs[0]!)).toContain(P.case(caseId)[0].toBase58());
  });

  it('release_clue carries the index, text and salt to the rollup', async () => {
    const { layer, ixs } = (await run({ kind: 'release_clue', index: 3 }, { kind: 'clue', index: 3, text: 'A muddy boot', salt: new Uint8Array(32).fill(9) }))[0]!;
    expect(layer).toBe('er');
    expect(ixs[0]!.data.subarray(0, 8)).toEqual(disc('release_clue'));
    expect(ixs[0]!.data[8]).toBe(3);
    expect(ixs[0]!.data.toString()).toContain('A muddy boot');
  });

  it('close_market and one undelegate_position per Position go to the rollup', async () => {
    expect((await run({ kind: 'close_market' }))[0]!.layer).toBe('er');
    const positions = [Keypair.generate().publicKey, Keypair.generate().publicKey];
    const out = await run({ kind: 'undelegate_positions', positions: positions.map((p) => p.toBase58()) });
    expect(out).toHaveLength(2);
    expect(out.every((o) => o.layer === 'er')).toBe(true);
    expect(keys(out[1]!.ixs[0]!)).toContain(positions[1]!.toBase58());
  });

  it('refuses to release a clue or reveal without the secret', async () => {
    await expect(chain.exec({ kind: 'release_clue', index: 0 })).rejects.toThrow(/secret/);
    await expect(chain.exec({ kind: 'reveal' })).rejects.toThrow(/secret/);
  });
});
