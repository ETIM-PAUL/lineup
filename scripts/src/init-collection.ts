/**
 * Creates the game's Metaplex Core collection once (phase 14). Its update authority is a program PDA, so only the
 * program can add case files to it.
 *
 *   PUBLIC_BASE_URL=https://lineup.example pnpm devnet:collection
 *
 * PUBLIC_BASE_URL is where the case service runs: asset metadata is served at <PUBLIC_BASE_URL>/collectibles.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AnchorProvider, Program, type Idl } from '@anchor-lang/core';
import { Keypair, PublicKey, SystemProgram, Transaction } from '@solana/web3.js';
import { pdas } from '@lineup/shared/accounts';
import { DEPLOYER_PATH, ROOT, connections, loadKeypair } from './common';

const CORE = new PublicKey('CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d');

export async function initCollectionIx(idl: Idl, admin: PublicKey, collection: PublicKey, publicBase: string) {
  const programId = new PublicKey(idl.address);
  const P = pdas(programId);
  const wallet = { publicKey: admin, signTransaction: async (t: never) => t, signAllTransactions: async (t: never) => t };
  const { base } = connections();
  const program = new Program(idl, new AnchorProvider(base, wallet as never, {}));
  const m = (program.methods as any).initCollection(`${publicBase}/collectibles`, `${publicBase}/collection.json`);
  return m
    .accountsPartial({
      admin,
      config: P.config()[0],
      info: P.collection()[0],
      collection,
      collectionAuthority: P.collectionAuthority()[0],
      coreProgram: CORE,
      systemProgram: SystemProgram.programId,
    })
    .instruction();
}

async function main() {
  const publicBase = process.env.PUBLIC_BASE_URL;
  if (!publicBase || !/^https?:\/\//.test(publicBase)) throw new Error('set PUBLIC_BASE_URL to where the case service runs, for example https://lineup.example');
  const idl = JSON.parse(readFileSync(resolve(ROOT, 'target/idl/lineup.json'), 'utf8')) as Idl;
  const admin = loadKeypair(DEPLOYER_PATH);
  const { base } = connections();
  const info = await base.getAccountInfo(pdas(new PublicKey(idl.address)).collection()[0]);
  if (info) throw new Error('the collection already exists');
  const collection = Keypair.generate();
  const tx = new Transaction().add(await initCollectionIx(idl, admin.publicKey, collection.publicKey, publicBase));
  tx.feePayer = admin.publicKey;
  const { blockhash, lastValidBlockHeight } = await base.getLatestBlockhash('confirmed');
  tx.recentBlockhash = blockhash;
  tx.sign(admin, collection);
  const sig = await base.sendRawTransaction(tx.serialize());
  await base.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, 'confirmed');
  writeFileSync(resolve(ROOT, 'keys/collection.json'), JSON.stringify(Array.from(collection.secretKey)), { mode: 0o600 });
  console.log(`collection ${collection.publicKey.toBase58()} created (${sig})`);
}

if (process.argv[1]?.endsWith('init-collection.ts')) {
  main().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}
