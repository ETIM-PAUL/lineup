import { PublicKey } from '@solana/web3.js';

/** PDA seeds. Mirror programs/lineup/src/constants.rs. */
export const SEEDS = {
  config: 'config',
  case: 'case',
  round: 'round',
  vault: 'vault',
  market: 'market',
  position: 'position',
  receipt: 'receipt',
  deny: 'deny',
  pool: 'pool',
  draw: 'draw',
  bond: 'bond',
  bondVault: 'bond_vault',
  roundBond: 'round_bond',
  collection: 'collection',
  collectionAuthority: 'collection_authority',
  caseFile: 'casefile',
} as const;

/** Account sizes in bytes including the 8-byte discriminator (docs/phase-04 section 4). */
export const ACCOUNT_SIZES = {
  Config: 204,
  Case: 355,
  Round: 193,
  Market: 2029,
  Position: 171,
  Receipt: 82,
  Deny: 41,
  Draw: 70,
  CasePool: 1037,
  CollectionInfo: 141,
  CaseFile: 135,
} as const;

const s = (v: string) => Buffer.from(v);

export const pdas = (programId: PublicKey) => {
  const find = (seeds: (Buffer | Uint8Array)[]) => PublicKey.findProgramAddressSync(seeds, programId);
  const u64le = (n: bigint | number) => {
    const b = Buffer.alloc(8);
    // DataView, not Buffer.writeBigUInt64LE: the browser's Buffer polyfill does not have it.
    new DataView(b.buffer, b.byteOffset, 8).setBigUint64(0, BigInt(n), true);
    return b;
  };
  return {
    config: () => find([s(SEEDS.config)]),
    case: (caseId16: Uint8Array) => {
      if (caseId16.length !== 16) throw new Error('case id must be 16 bytes');
      return find([s(SEEDS.case), caseId16]);
    },
    round: (roundId: bigint | number) => find([s(SEEDS.round), u64le(roundId)]),
    vault: (round: PublicKey) => find([s(SEEDS.vault), round.toBuffer()]),
    market: (round: PublicKey) => find([s(SEEDS.market), round.toBuffer()]),
    position: (round: PublicKey, owner: PublicKey) =>
      find([s(SEEDS.position), round.toBuffer(), owner.toBuffer()]),
    receipt: (round: PublicKey, owner: PublicKey) =>
      find([s(SEEDS.receipt), round.toBuffer(), owner.toBuffer()]),
    deny: (wallet: PublicKey) => find([s(SEEDS.deny), wallet.toBuffer()]),
    pool: () => find([s(SEEDS.pool)]),
    draw: (round: PublicKey) => find([s(SEEDS.draw), round.toBuffer()]),
    bond: () => find([s(SEEDS.bond)]),
    bondVault: () => find([s(SEEDS.bondVault)]),
    roundBond: (round: PublicKey) => find([s(SEEDS.roundBond), round.toBuffer()]),
    collection: () => find([s(SEEDS.collection)]),
    collectionAuthority: () => find([s(SEEDS.collectionAuthority)]),
    caseFile: (round: PublicKey, owner: PublicKey) => find([s(SEEDS.caseFile), round.toBuffer(), owner.toBuffer()]),
  };
};
