import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Keypair, PublicKey } from '@solana/web3.js';
import { describe, expect, it } from 'vitest';
import { ACCOUNT_SIZES, pdas } from './accounts';

const program = new PublicKey('5iZ9ZUE9LaizSBPuEZxDm3xzYy9myBoG7azPFBuiEXY9');
const p = pdas(program);

describe('PDA helpers', () => {
  it('are deterministic and distinct per input', () => {
    const owner = Keypair.generate().publicKey;
    const [r1] = p.round(1);
    const [r2] = p.round(2);
    expect(p.round(1)[0].equals(r1)).toBe(true);
    expect(r1.equals(r2)).toBe(false);
    expect(p.market(r1)[0].equals(p.vault(r1)[0])).toBe(false);
    expect(p.position(r1, owner)[0].equals(p.receipt(r1, owner)[0])).toBe(false);
    expect(p.position(r1, owner)[0].equals(p.position(r2, owner)[0])).toBe(false);
  });
  it('reject a case id that is not 16 bytes', () => {
    expect(() => p.case(new Uint8Array(15))).toThrow();
  });
});

// Cross-check ACCOUNT_SIZES against the sizes pinned in the Rust test
// (programs/lineup/src/state/mod.rs). The Rust test is authoritative: it computes the real
// layout from the structs. Anchor only puts accounts in the IDL once an instruction uses them,
// so the IDL can't be used for this until phase 6.
describe('sizes vs Rust size test', () => {
  const rust = readFileSync(resolve(__dirname, '../../../programs/lineup/src/state/mod.rs'), 'utf8');
  const pinned = new Map(
    [...rust.matchAll(/total::<(\w+)>\(\),\s*(\d+)\)/g)].map((m) => [m[1]!, Number(m[2])]),
  );
  it('pins every account', () => {
    expect([...pinned.keys()].sort()).toEqual(Object.keys(ACCOUNT_SIZES).sort());
  });
  for (const [name, expected] of Object.entries(ACCOUNT_SIZES)) {
    it(`${name} = ${expected} bytes`, () => {
      expect(pinned.get(name)).toBe(expected);
    });
  }
});
