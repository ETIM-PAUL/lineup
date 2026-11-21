/**
 * Phase 3 "done" check: a hello-world account delegates to an Ephemeral Rollup, is mutated there
 * without base-layer fees, commits back to Solana, and is undelegated.
 *
 *   pnpm devnet:hello
 *
 * Requires: program deployed to the chosen cluster, deployer funded.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AnchorProvider, Program, type Idl } from '@anchor-lang/core';
import { GetCommitmentSignature, DELEGATION_PROGRAM_ID } from '@magicblock-labs/ephemeral-rollups-sdk';
import {
  Connection,
  Keypair,
  PublicKey,
  Transaction,
  TransactionInstruction,
  VersionedTransaction,
  sendAndConfirmTransaction,
} from '@solana/web3.js';
import { DEPLOYER_PATH, ROOT, cluster, connections, loadKeypair, until } from './common';

const idl = JSON.parse(readFileSync(resolve(ROOT, 'target/idl/lineup.json'), 'utf8')) as Idl;
const PROGRAM_ID = new PublicKey(idl.address);

type PingProgram = Program<Idl>;
type IxBuilder = {
  accounts(a: Record<string, PublicKey>): IxBuilder;
  remainingAccounts(a: { pubkey: PublicKey; isSigner: boolean; isWritable: boolean }[]): IxBuilder;
  instruction(): Promise<TransactionInstruction>;
};
/** The IDL is loaded at runtime, so method names are checked at runtime (a typo throws). */
const ix = (p: PingProgram, name: string): IxBuilder => {
  const m = (p.methods as unknown as Record<string, (() => IxBuilder) | undefined>)[name];
  if (!m) throw new Error(`IDL has no instruction ${name}`);
  return m();
};
/** Minimal wallet (the package's own `Wallet` re-export is invisible to Node's ESM/CJS interop). */
const walletFor = (kp: Keypair) => ({
  publicKey: kp.publicKey,
  signTransaction: async <T extends Transaction | VersionedTransaction>(tx: T): Promise<T> => {
    if (tx instanceof Transaction) tx.partialSign(kp);
    else tx.sign([kp]);
    return tx;
  },
  signAllTransactions: async <T extends Transaction | VersionedTransaction>(txs: T[]): Promise<T[]> => {
    for (const tx of txs) {
      if (tx instanceof Transaction) tx.partialSign(kp);
      else tx.sign([kp]);
    }
    return txs;
  },
});
const makeProgram = (conn: Connection, kp: Keypair): PingProgram =>
  new Program(idl, new AnchorProvider(conn, walletFor(kp), { commitment: 'confirmed' }));

async function sendBase(conn: Connection, kp: Keypair, i: TransactionInstruction) {
  return sendAndConfirmTransaction(conn, new Transaction().add(i), [kp], { commitment: 'confirmed' });
}

/** ER transactions: blockhash and confirmation both come from the rollup, not Solana. */
async function sendEr(er: Connection, kp: Keypair, i: TransactionInstruction) {
  const tx = new Transaction().add(i);
  tx.feePayer = kp.publicKey;
  tx.recentBlockhash = (await er.getLatestBlockhash()).blockhash;
  return sendAndConfirmTransaction(er, tx, [kp], { skipPreflight: true, commitment: 'confirmed' });
}

const fetchCount = async (p: PingProgram, pda: PublicKey): Promise<number | null> => {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const acc: any = await (p.account as any).ping.fetch(pda);
    return Number(acc.count);
  } catch {
    return null;
  }
};

const ownerOf = async (c: Connection, pda: PublicKey) => (await c.getAccountInfo(pda))?.owner.toBase58() ?? null;

async function main() {
  const c = cluster();
  const { base, er, erValidator } = connections(c);
  const kp = loadKeypair(DEPLOYER_PATH);
  const [pda] = PublicKey.findProgramAddressSync([Buffer.from('ping'), kp.publicKey.toBuffer()], PROGRAM_ID);
  const baseProg = makeProgram(base, kp);
  const erProg = makeProgram(er, kp);

  console.log(`cluster ${c} | program ${PROGRAM_ID.toBase58()} | user ${kp.publicKey.toBase58()}`);
  console.log(`ping PDA ${pda.toBase58()}`);

  if (!(await base.getAccountInfo(PROGRAM_ID))?.executable) {
    throw new Error(`program ${PROGRAM_ID.toBase58()} is not deployed on ${c}`);
  }

  // 1. initialise (skip if it exists from an earlier run)
  let owner = await ownerOf(base, pda);
  if (!owner) {
    const i = await ix(baseProg, 'initialize').accounts({ user: kp.publicKey }).instruction();
    console.log('1. initialize  ', await sendBase(base, kp, i));
    owner = await ownerOf(base, pda);
  } else {
    console.log('1. initialize   skipped, account already exists');
  }

  // 2. delegate to the ER validator (skip if a previous run left it delegated)
  if (owner === PROGRAM_ID.toBase58()) {
    const i = await ix(baseProg, 'delegate')
      .accounts({ payer: kp.publicKey, pda })
      .remainingAccounts([{ pubkey: new PublicKey(erValidator), isSigner: false, isWritable: false }])
      .instruction();
    console.log('2. delegate    ', await sendBase(base, kp, i));
  } else {
    console.log('2. delegate     skipped, already delegated');
  }
  await until('base owner = delegation program', async () => (await ownerOf(base, pda)) === DELEGATION_PROGRAM_ID.toBase58());
  console.log(`   owner on Solana is now the delegation program`);

  // 3. mutate on the ER (no SOL fee)
  const erStart = await until('account visible on ER', () => fetchCount(erProg, pda).then((v) => (v === null ? null : { v })));
  const t0 = Date.now();
  for (let i = 0; i < 3; i++) {
    const i = await ix(erProg, 'increment').accounts({ ping: pda }).instruction();
    await sendEr(er, kp, i);
  }
  const erMs = (Date.now() - t0) / 3;
  const afterEr = await fetchCount(erProg, pda);
  console.log(`3. 3x increment on ER: ${erStart.v} -> ${afterEr}  (~${erMs.toFixed(0)} ms each)`);
  if (afterEr !== erStart.v + 3) throw new Error('ER count mismatch');

  // 4. increment + commit back to Solana, account stays delegated
  const commitIx = await ix(erProg, 'incrementAndCommit').accounts({ payer: kp.publicKey }).instruction();
  const erSig = await sendEr(er, kp, commitIx);
  const baseSig = await GetCommitmentSignature(erSig, er);
  const expected = erStart.v + 4;
  const committed = await until(`base count = ${expected}`, async () => ((await fetchCount(baseProg, pda)) === expected ? true : null));
  console.log(`4. commit      ER tx ${erSig}\n               Solana commit tx ${baseSig}\n               base count = ${expected}: ${committed}`);

  // 5. commit + undelegate: ownership returns to our program
  const undelegateIx = await ix(erProg, 'undelegate').accounts({ payer: kp.publicKey }).instruction();
  const undelSig = await sendEr(er, kp, undelegateIx);
  console.log('5. undelegate  ER tx', undelSig);
  await until('base owner = program', async () => (await ownerOf(base, pda)) === PROGRAM_ID.toBase58(), 90_000);
  const final = await fetchCount(baseProg, pda);
  if (final !== expected) throw new Error(`final base count ${final} != ${expected}`);

  console.log(`\nPASS: delegated, ran ${final! - erStart.v} txs on the ER, committed to Solana, undelegated. Final count ${final}.`);
}

main().catch((e) => {
  console.error('\nFAIL:', e instanceof Error ? e.message : e);
  process.exit(1);
});
