/**
 * Phase 9 "done" check: a whole round with simulated traders runs on the Ephemeral Rollup and its
 * final state commits to Solana devnet correctly. It then settles the round on Solana (phase 8).
 *
 *   pnpm devnet:round                 # 50 traders, half of them signing with session keys
 *   TRADERS=10 pnpm devnet:round      # smaller dry run
 *
 * What it does, in order:
 *   1. base:  fund traders, seal a case, create_round, open_round, delegate the Market
 *   2. base:  every trader join_round + delegate_position (half also create a session key)
 *   3. ER:    clues are released on schedule, traders buy and sell at random for the whole round
 *   4. ER:    after the end: snapshot, close_market (commit + undelegate), undelegate every Position
 *   5. base:  check the committed state equals the ER snapshot, shares and value are conserved,
 *             the pool matches the exact LMSR cost
 *   6. base:  finalize_close, reveal, claim for everyone, collect_fees; check USDC adds up exactly
 *
 * Needs the program deployed (with the phase 9 instructions) and the deployer funded.
 */
import { createHash, randomInt } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import anchor, { AnchorProvider, Program, type Idl } from '@anchor-lang/core';

// BN is a getter on the CommonJS module, so Node's ESM loader cannot see it as a named export.
const BN = anchor.BN;
type BN = InstanceType<typeof anchor.BN>;
import { DELEGATION_PROGRAM_ID, MAGIC_PROGRAM_ID, MAGIC_CONTEXT_ID } from '@magicblock-labs/ephemeral-rollups-sdk';
import {
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createMintToInstruction,
  getAccount,
  getAssociatedTokenAddressSync,
} from '@solana/spl-token';
import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  type Signer,
} from '@solana/web3.js';
import {
  CLAIM_WINDOW_SECS,
  CLUE_INTERVAL_SECS,
  FEE_BPS,
  LMSR_B_USDC,
  REVEAL_TIMEOUT_SECS,
  ROUND_LENGTH_SECS,
  CLUE_PAUSE_SECS,
  USDC_DECIMALS,
} from '@lineup/shared';
import { pdas } from '@lineup/shared/accounts';
import { sealCase } from '@lineup/shared/commit';
import { DEPLOYER_PATH, ROOT, USDC_MINT_PATH, cluster, connections, loadKeypair, sleep, until } from './common';
import { SolanaChain, runKeeper, DEFAULT_CONFIG, type Secrets } from '@lineup/backend';
import { conservation, poolMatchesLmsr, sameMarket, samePosition, type Problem } from './round-checks';

const TRADERS = Number(process.env.TRADERS ?? 50);
const SESSION_SHARE = Number(process.env.SESSION_SHARE ?? 0.5);
const DEPOSIT_USDC = 50n;
const SETUP_LEAD_SECS = Number(process.env.SETUP_LEAD_SECS ?? 240);
const CONCURRENCY = Number(process.env.CONCURRENCY ?? 3); // the public devnet RPC rate-limits above this
const U = 10n ** BigInt(USDC_DECIMALS);

const idl = JSON.parse(readFileSync(resolve(ROOT, 'target/idl/lineup.json'), 'utf8')) as Idl;
const PROGRAM_ID = new PublicKey(idl.address);
const SESSION_PROGRAM = new PublicKey('KeyspM2ssCJbqUhQ4k7sveSiY4WjnYsrXkC8oDbwde5');
const P = pdas(PROGRAM_ID);

// ---------------------------------------------------------------- plumbing

type Ix = TransactionInstruction;
interface Builder {
  accountsPartial(a: Record<string, PublicKey | null>): Builder;
  instruction(): Promise<Ix>;
}
/** The IDL is loaded at runtime, so instruction names are checked at runtime (a typo throws). */
const build = (p: Program<Idl>, name: string, args: unknown[], accounts: Record<string, PublicKey | null>): Promise<Ix> => {
  const m = (p.methods as unknown as Record<string, ((...a: unknown[]) => Builder) | undefined>)[name];
  if (!m) throw new Error(`IDL has no instruction ${name}`);
  return m(...args).accountsPartial(accounts).instruction();
};
const wallet = (kp: Keypair) => ({
  publicKey: kp.publicKey,
  signTransaction: async <T>(tx: T) => tx,
  signAllTransactions: async <T>(txs: T[]) => txs,
});
const program = (c: Connection, kp: Keypair) => new Program(idl, new AnchorProvider(c, wallet(kp) as never, { commitment: 'confirmed' }));

async function pool<T>(items: T[], n: number, fn: (x: T, i: number) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      for (;;) {
        const i = next++;
        if (i >= items.length) return;
        await fn(items[i]!, i);
      }
    }),
  );
}

async function sendBase(c: Connection, signers: Signer[], ixs: Ix[], units?: number) {
  // The public devnet RPC answers 429 under load, so retry with backoff before giving up.
  for (let attempt = 0; ; attempt++) {
    try {
      const tx = new Transaction();
      if (units) tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units }));
      tx.add(...ixs);
      tx.feePayer = signers[0]!.publicKey;
      const { blockhash, lastValidBlockHeight } = await c.getLatestBlockhash('confirmed');
      tx.recentBlockhash = blockhash;
      tx.sign(...signers);
      const sig = await c.sendRawTransaction(tx.serialize(), { skipPreflight: false, preflightCommitment: 'confirmed' });
      const r = await c.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, 'confirmed');
      if (r.value.err) throw new Error(`base tx ${sig} failed: ${JSON.stringify(r.value.err)}`);
      return sig;
    } catch (e) {
      const msg = (e as Error).message;
      if (attempt >= 5 || !/429|rate limit|Too Many|blockhash not found|block height exceeded/i.test(msg)) throw e;
      await sleep(1_500 * (attempt + 1));
    }
  }
}

/** ER transactions skip preflight and confirm by polling, so 50 traders do not open 50 websockets. */
let erBlockhash: { hash: string; at: number } | null = null;
async function erHash(er: Connection) {
  if (!erBlockhash || Date.now() - erBlockhash.at > 20_000) erBlockhash = { hash: (await er.getLatestBlockhash()).blockhash, at: Date.now() };
  return erBlockhash.hash;
}
class TxFailed extends Error {
  constructor(
    public sig: string,
    public custom: number | null,
    msg: string,
  ) {
    super(msg);
  }
}
async function sendEr(er: Connection, signers: Signer[], ixs: Ix[]) {
  const tx = new Transaction().add(...ixs);
  tx.feePayer = signers[0]!.publicKey;
  tx.recentBlockhash = await erHash(er);
  tx.sign(...signers);
  const sig = await er.sendRawTransaction(tx.serialize(), { skipPreflight: true });
  for (let i = 0; i < 80; i++) {
    const s = (await er.getSignatureStatuses([sig])).value[0];
    if (s?.err) {
      const custom = (s.err as { InstructionError?: [number, { Custom?: number }] }).InstructionError?.[1]?.Custom ?? null;
      throw new TxFailed(sig, custom, `ER tx ${sig} failed: ${JSON.stringify(s.err)}`);
    }
    if (s && (s.confirmationStatus === 'confirmed' || s.confirmationStatus === 'finalized')) return sig;
    await sleep(400);
  }
  throw new Error(`ER tx ${sig} not confirmed in 32 s`);
}

const big = (x: { toString(): string }) => BigInt(x.toString());
const ownerOf = async (c: Connection, k: PublicKey) => (await c.getAccountInfo(k))?.owner.toBase58() ?? null;
const nowSecs = () => Math.floor(Date.now() / 1000);
const step = (s: string) => console.log(`\n== ${s}`);
const sleepUntil = async (unix: number) => {
  const ms = unix * 1000 - Date.now();
  if (ms > 0) await sleep(ms);
};

interface MarketAcc {
  state: Record<string, unknown>;
  q: BN[];
  collected: BN;
  fees: BN;
  trades: number;
  nextClue: number;
}
interface PositionAcc {
  cash: BN;
  shares: BN[];
  trades: number;
}
const asMarket = (m: MarketAcc) => ({ q: m.q.map(big), collected: big(m.collected), fees: big(m.fees), trades: m.trades });
const asPosition = (p: PositionAcc) => ({ cash: big(p.cash), shares: p.shares.map(big), trades: p.trades });

/** Anchor-format instruction for the session-keys program (create_session_v2). */
function createSessionIx(signer: PublicKey, authority: PublicKey, validUntil: number): Ix {
  const token = sessionToken(signer, authority);
  const disc = createHash('sha256').update('global:create_session_v2').digest().subarray(0, 8);
  const until = Buffer.alloc(8);
  until.writeBigInt64LE(BigInt(validUntil));
  const data = Buffer.concat([disc, Buffer.from([1, 0]), Buffer.from([1]), until, Buffer.from([0])]);
  return new TransactionInstruction({
    programId: SESSION_PROGRAM,
    keys: [
      { pubkey: token, isSigner: false, isWritable: true },
      { pubkey: signer, isSigner: true, isWritable: true },
      { pubkey: authority, isSigner: true, isWritable: true },
      { pubkey: authority, isSigner: true, isWritable: false },
      { pubkey: PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data,
  });
}
const sessionToken = (signer: PublicKey, authority: PublicKey) =>
  PublicKey.findProgramAddressSync([Buffer.from('session_token_v2'), PROGRAM_ID.toBuffer(), signer.toBuffer(), authority.toBuffer()], SESSION_PROGRAM)[0];

interface Trader {
  kp: Keypair;
  usdc: PublicKey;
  position: PublicKey;
  receipt: PublicKey;
  session: Keypair | null;
  token: PublicKey | null;
  delegated: boolean;
}

// ---------------------------------------------------------------- main

async function main() {
  const c = cluster();
  const { base, er, erValidator } = connections(c);
  const admin = loadKeypair(DEPLOYER_PATH);
  // After `pnpm devnet:faucet-key` the test mint's authority is the faucet key, not the deployer.
  const minter = existsSync(resolve(ROOT, 'keys/faucet.json')) ? loadKeypair('keys/faucet.json') : admin;
  const mintKp = loadKeypair(USDC_MINT_PATH);
  const mint = mintKp.publicKey;
  const baseProg = program(base, admin);
  const erProg = program(er, admin);
  const problems: Problem[] = [];
  const problem = (ps: Problem[]) => problems.push(...ps);

  console.log(`cluster ${c} | program ${PROGRAM_ID.toBase58()} | ${TRADERS} traders, ${Math.round(SESSION_SHARE * 100)}% on session keys`);
  const ex = await base.getAccountInfo(PROGRAM_ID);
  if (!ex?.executable) throw new Error('program is not deployed on this cluster');
  if (!idl.instructions.some((i) => i.name === 'open_round')) throw new Error('target/idl/lineup.json is stale: run anchor build');
  const adminBal = (await base.getBalance(admin.publicKey)) / 1e9;
  console.log(`deployer ${admin.publicKey.toBase58()} has ${adminBal.toFixed(3)} SOL`);
  if (adminBal < 1.2) throw new Error('deployer needs about 1.2 SOL to fund the traders and rent');

  // ---- 1. config, case, round, market
  step('1. setup on Solana');
  const [configPda] = P.config();
  const treasury = getAssociatedTokenAddressSync(mint, admin.publicKey);
  if (!(await base.getAccountInfo(configPda))) {
    await sendBase(base, [admin], [
      await build(baseProg, 'initializeConfig', [{
        treasury,
        usdcMint: mint,
        erValidator: new PublicKey(erValidator),
        bUsdc: new BN(LMSR_B_USDC).mul(new BN(U.toString())),
        feeBps: FEE_BPS,
        minTrade: new BN(1_000_000),
        maxTrade: new BN(100_000_000),
        minDeposit: new BN(1_000_000),
        maxDeposit: new BN(500_000_000),
        cluePauseSecs: CLUE_PAUSE_SECS,
        clueIntervalSecs: CLUE_INTERVAL_SECS,
        roundLenSecs: ROUND_LENGTH_SECS,
        revealTimeoutSecs: REVEAL_TIMEOUT_SECS,
        claimWindowSecs: CLAIM_WINDOW_SECS,
      }], { admin: admin.publicKey, config: configPda, systemProgram: SystemProgram.programId }),
    ]);
    console.log('config initialised');
  }
  const cfg = (await (baseProg.account as any).config.fetch(configPda)) as { erValidator: PublicKey; nextRoundId: BN; bUsdc: BN };
  if (cfg.erValidator.toBase58() !== erValidator) throw new Error(`config pins validator ${cfg.erValidator.toBase58()}, expected ${erValidator}`);
  const bUsdc = Number(big(cfg.bUsdc)) / 1e6;

  // The operator's bond: each round pledges BOND_PER_ROUND_USDC of it, and the vault must hold enough to cover it.
  const bondPerRound = BigInt(Math.round(Number(process.env.BOND_PER_ROUND_USDC ?? 10) * 1e6));
  if (!(await base.getAccountInfo(P.bond()[0]))) {
    await sendBase(base, [admin], [
      await build(baseProg, 'initBond', [new BN(bondPerRound.toString())], {
        admin: admin.publicKey, config: configPda, bond: P.bond()[0], usdcMint: mint, bondVault: P.bondVault()[0],
        tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId,
      }),
    ]);
    console.log('bond created');
  }
  {
    const have = (await getAccount(base, P.bondVault()[0])).amount;
    const bondAcc = (await (baseProg.account as any).bond.fetch(P.bond()[0])) as { reserved: BN };
    const need = BigInt(bondAcc.reserved.toString()) + bondPerRound;
    if (have < need) {
      await sendBase(base, [admin], [
        await build(baseProg, 'fundBond', [new BN((need - have + bondPerRound).toString())], {
          admin: admin.publicKey, config: configPda, from: treasury, bondVault: P.bondVault()[0], bond: P.bond()[0], tokenProgram: TOKEN_PROGRAM_ID,
        }),
      ]);
      console.log(`funded the bond to cover ${Number(bondPerRound) / 1e6} USDC per round`);
    }
  }

  const fixture = JSON.parse(readFileSync(resolve(ROOT, 'packages/case-generator/cases/lineup-001.json'), 'utf8')) as {
    culprit: number;
    clues: { index: number; text: string }[];
  };
  const caseName = `devnet-${Date.now()}`;
  const sealed = sealCase({ case_id: caseName, culprit: fixture.culprit, clues: fixture.clues });
  const [casePda] = P.case(sealed.publicPart.caseId16);
  await sendBase(base, [admin], [
    await build(baseProg, 'createCase', [
      Array.from(sealed.publicPart.caseId16),
      Array.from(sealed.publicPart.culpritCommit),
      sealed.publicPart.clueCommits.map((h) => Array.from(h)),
    ], { admin: admin.publicKey, config: configPda, case: casePda, pool: P.pool()[0], systemProgram: SystemProgram.programId }),
  ]);
  console.log(`sealed case ${caseName}`);

  // Traders: keys are saved so leftover SOL can be recovered if the run dies half way.
  const traders: Trader[] = Array.from({ length: TRADERS }, (_, i) => {
    const kp = Keypair.generate();
    const useSession = i < Math.round(TRADERS * SESSION_SHARE);
    const session = useSession ? Keypair.generate() : null;
    return {
      kp,
      usdc: getAssociatedTokenAddressSync(mint, kp.publicKey),
      position: PublicKey.default,
      receipt: PublicKey.default,
      session,
      token: session ? sessionToken(session.publicKey, kp.publicKey) : null,
      delegated: false,
    };
  });
  mkdirSync(resolve(ROOT, 'target'), { recursive: true });
  writeFileSync(
    resolve(ROOT, 'target/round-traders.json'),
    JSON.stringify(traders.map((t) => ({ trader: Array.from(t.kp.secretKey), session: t.session ? Array.from(t.session.secretKey) : null }))),
    { mode: 0o600 },
  );

  // fund traders: 0.02 SOL each (rent for Position and Receipt, fees), 0.003 for session keys, 100 USDC
  for (let i = 0; i < traders.length; i += 4) {
    const chunk = traders.slice(i, i + 4); // 4 per transaction: 8 exceeds the 1232-byte limit
    const ixs: Ix[] = [];
    for (const t of chunk) {
      ixs.push(SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: t.kp.publicKey, lamports: 20_000_000 }));
      if (t.session) ixs.push(SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: t.session.publicKey, lamports: 3_000_000 }));
      ixs.push(createAssociatedTokenAccountIdempotentInstruction(admin.publicKey, t.usdc, t.kp.publicKey, mint));
      ixs.push(createMintToInstruction(mint, t.usdc, minter.publicKey, 100n * U));
    }
    await sendBase(base, minter === admin ? [admin] : [admin, minter], ixs, 400_000);
  }
  console.log(`funded ${traders.length} traders`);

  const adminUsdc = await getAccount(base, treasury);
  const treasuryBefore = adminUsdc.amount;

  const roundId = big(cfg.nextRoundId);
  const [roundPda] = P.round(roundId);
  const [vaultPda] = P.vault(roundPda);
  const [marketPda] = P.market(roundPda);
  const baseNow = (await base.getBlockTime(await base.getSlot('confirmed'))) ?? nowSecs();
  const startTs = Math.max(baseNow, nowSecs()) + SETUP_LEAD_SECS;
  const endTs = startTs + ROUND_LENGTH_SECS;
  await sendBase(base, [admin], [
    await build(baseProg, 'createRound', [new BN(startTs)], {
      admin: admin.publicKey, config: configPda, round: roundPda, usdcMint: mint, vault: vaultPda, treasury,
      bond: P.bond()[0], bondVault: P.bondVault()[0], roundBond: P.roundBond(roundPda)[0],
      tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId,
    }),
  ]);
  console.log(`round ${roundId} created: starts ${new Date(startTs * 1000).toISOString()}, ends ${new Date(endTs * 1000).toISOString()}`);
  const delegationAccounts = (pda: PublicKey, field: 'market' | 'position') => {
    const rec = PublicKey.findProgramAddressSync([Buffer.from('delegation'), pda.toBuffer()], new PublicKey(DELEGATION_PROGRAM_ID))[0];
    const meta = PublicKey.findProgramAddressSync([Buffer.from('delegation-metadata'), pda.toBuffer()], new PublicKey(DELEGATION_PROGRAM_ID))[0];
    const buf = PublicKey.findProgramAddressSync([Buffer.from('buffer'), pda.toBuffer()], PROGRAM_ID)[0];
    return {
      [`buffer${field === 'market' ? 'Market' : 'Position'}`]: buf,
      [`delegationRecord${field === 'market' ? 'Market' : 'Position'}`]: rec,
      [`delegationMetadata${field === 'market' ? 'Market' : 'Position'}`]: meta,
      ownerProgram: PROGRAM_ID,
      delegationProgram: new PublicKey(DELEGATION_PROGRAM_ID),
      systemProgram: SystemProgram.programId,
    };
  };

  // ---- the keeper: from here on, no hand-sent lifecycle transactions
  // It requests the VRF draw, opens the round on the drawn case, delegates the Market, releases the clues,
  // closes the Market, finalizes, reveals and brings every Position back. This script only plays the players.
  const secrets: Secrets = {
    clue: async (i) => ({ text: sealed.secrets.clueTexts[i]!, salt: sealed.secrets.clueSalts[i]! }),
    culprit: async () => ({ culprit: sealed.secrets.culprit, salt: sealed.secrets.culpritSalt }),
  };
  const chain = new SolanaChain({ idl, base, er, keeper: admin, roundId });
  const keeperStart = Date.now();
  const keeperLog: string[] = [];
  const keeperDone = runKeeper({
    chain,
    secrets,
    now: nowSecs,
    sleep: async (ms) => {
      await sleep(ms);
    },
    config: { ...DEFAULT_CONFIG, drawLeadSecs: Math.max(SETUP_LEAD_SECS - 60, 30), closeAfterSecs: 12 },
    log: (l) => {
      const line = `${((Date.now() - keeperStart) / 1000).toFixed(0).padStart(4)} s  keeper: ${l}`;
      keeperLog.push(line);
      console.log(line);
    },
  });
  keeperDone.catch(() => {}); // surfaced when awaited below; this stops an early crash becoming an unhandled rejection
  await Promise.race([
    until('keeper opened the round and delegated the Market', async () => (await ownerOf(base, marketPda)) === new PublicKey(DELEGATION_PROGRAM_ID).toBase58(), 240_000, 1_000),
    keeperDone.then(() => { throw new Error('keeper finished before the Market was delegated'); }),
  ]);
  console.log('market delegated to', erValidator, '(by the keeper)');

  // ---- 2. players join and delegate
  step('2. players join and delegate their positions');
  const t0 = Date.now();
  await pool(traders, CONCURRENCY, async (t) => {
    t.position = P.position(roundPda, t.kp.publicKey)[0];
    t.receipt = P.receipt(roundPda, t.kp.publicKey)[0];
    const [deny] = P.deny(t.kp.publicKey);
    const prog = program(base, t.kp);
    const join = await build(prog, 'joinRound', [new BN((DEPOSIT_USDC * U).toString())], {
      player: t.kp.publicKey, config: configPda, round: roundPda, deny, vault: vaultPda, playerUsdc: t.usdc,
      position: t.position, receipt: t.receipt, tokenProgram: TOKEN_PROGRAM_ID, systemProgram: SystemProgram.programId,
    });
    await sendBase(base, [t.kp], [join]);
    const del = await build(prog, 'delegatePosition', [], {
      owner: t.kp.publicKey, round: roundPda, position: t.position, ...delegationAccounts(t.position, 'position'),
    });
    const ixs = [del];
    const signers: Signer[] = [t.kp];
    if (t.session) {
      ixs.push(createSessionIx(t.session.publicKey, t.kp.publicKey, endTs + 600));
      signers.push(t.session);
    }
    await sendBase(base, signers, ixs);
    t.delegated = true;
  });
  console.log(`${traders.length} joined and delegated in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  await until('positions visible on the ER', async () => {
    const infos = await er.getMultipleAccountsInfo(traders.map((t) => t.position));
    return infos.every((i) => i !== null);
  }, 90_000, 1_000);
  const roundAcc = (await (baseProg.account as any).round.fetch(roundPda)) as { totalDeposited: BN; players: number };
  const totalDeposited = big(roundAcc.totalDeposited);
  console.log(`ER sees all positions. deposits ${Number(totalDeposited) / 1e6} USDC from ${roundAcc.players} players`);

  // ---- 3. trade on the ER
  step('3. trading on the rollup');
  const waitMs = startTs * 1000 + 3_000 - Date.now();
  if (waitMs > 0) console.log(`waiting ${(waitMs / 1000).toFixed(0)} s for the round to start`);
  else console.log(`round already started ${(-waitMs / 1000).toFixed(0)} s ago`);
  await sleepUntil(startTs + 3);

  const stats = { ok: 0, rejected: new Map<string, number>(), latencies: [] as number[], clues: 0, sessionOk: 0 };
  const reject = (k: string) => stats.rejected.set(k, (stats.rejected.get(k) ?? 0) + 1);
  const errName = (code: number | null) => {
    const e = (idl.errors ?? []).find((x) => x.code === code);
    return e ? e.name : code === null ? 'unknown' : `code ${code}`;
  };
  const erProgs = new Map<string, Program<Idl>>();
  const favourite = randomInt(0, 4);
  await Promise.all(
    traders.map(async (t, idx) => {
      const signerKp = t.session ?? t.kp;
      const prog = erProgs.get(signerKp.publicKey.toBase58()) ?? program(er, signerKp);
      erProgs.set(signerKp.publicKey.toBase58(), prog);
      let cash = DEPOSIT_USDC * U;
      const held = [0n, 0n, 0n, 0n];
      await sleep(randomInt(0, 4_000)); // stagger
      while (nowSecs() < endTs - 1) {
        const buy = held.every((h) => h === 0n) || randomInt(0, 100) < 65;
        const suspect = buy ? (randomInt(0, 100) < 40 ? favourite : randomInt(0, 4)) : held.findIndex((h) => h > 0n);
        const shares = BigInt(randomInt(1, 6));
        const accounts = { signer: signerKp.publicKey, market: marketPda, position: t.position, sessionToken: t.token };
        try {
          const started = Date.now();
          const ix = buy
            ? await build(prog, 'buy', [suspect, new BN((shares * U).toString()), new BN(cash.toString())], accounts)
            : await build(prog, 'sell', [suspect, new BN((shares * U).toString()), new BN(0)], accounts);
          await sendEr(er, [signerKp], [ix]);
          stats.latencies.push(Date.now() - started);
          stats.ok++;
          if (t.session) stats.sessionOk++;
          if (buy) held[suspect]! += shares;
          else held[suspect] = held[suspect]! >= shares ? held[suspect]! - shares : 0n;
          if (idx === 0 && stats.ok % 25 === 1) console.log(`  trades so far: ${stats.ok} (${buy ? 'buy' : 'sell'} ${shares} of ${suspect}, ${Date.now() - started} ms)`);
        } catch (e) {
          reject(e instanceof TxFailed ? errName(e.custom) : `other: ${(e as Error).message.slice(0, 60)}`);
        }
        // Local cash tracking is only a slippage limit; resync from the ER now and then.
        if (stats.ok % 10 === 0) {
          try {
            const p = (await (prog.account as any).position.fetch(t.position)) as PositionAcc;
            cash = big(p.cash);
            p.shares.forEach((s, i) => (held[i] = big(s)));
          } catch { /* keep going */ }
        }
        await sleep(randomInt(4_000, 9_000));
      }
    }),
  );
  const lat = [...stats.latencies].sort((a, b) => a - b);
  const pct = (p: number) => lat[Math.min(lat.length - 1, Math.floor(lat.length * p))] ?? 0;
  console.log(`${stats.ok} trades confirmed on the ER (${stats.sessionOk} signed by session keys)`);
  console.log(`latency p50 ${pct(0.5)} ms, p95 ${pct(0.95)} ms`);
  console.log('rejected:', stats.rejected.size ? Object.fromEntries(stats.rejected) : 'none');
  if (stats.ok < TRADERS) problem([{ check: 'trading happened', detail: `only ${stats.ok} trades` }]);
  if (TRADERS >= 4 && stats.sessionOk === 0 && SESSION_SHARE > 0) problem([{ check: 'session keys work on the ER', detail: 'no session-signed trade succeeded' }]);

  // ---- 4. the keeper closes and brings everything back
  step('4. snapshot the rollup, then let the keeper close and undelegate');
  // The keeper waits 12 s after the end before closing, so this snapshot is the final rollup state.
  await sleepUntil(endTs + 3);
  const erMarketBefore = (await (erProg.account as any).market.fetch(marketPda)) as MarketAcc;
  const erPositions = new Map<string, ReturnType<typeof asPosition>>();
  await pool(traders, CONCURRENCY, async (t) => {
    erPositions.set(t.kp.publicKey.toBase58(), asPosition((await (erProg.account as any).position.fetch(t.position)) as PositionAcc));
  });
  console.log(`ER snapshot: ${erMarketBefore.trades} trades, q = [${erMarketBefore.q.map((x) => Number(big(x)) / 1e6).join(', ')}], ${erMarketBefore.nextClue}/8 clues out`);
  if (erMarketBefore.nextClue !== 8) problem([{ check: 'clue release', detail: `keeper released ${erMarketBefore.nextClue} of 8 clues` }]);

  const tKeeper = Date.now();
  const report = await keeperDone;
  console.log(`keeper finished: ${report.reason} (${report.steps.length} steps, ${report.retries} retries, ${((Date.now() - tKeeper) / 1000).toFixed(1)} s after the snapshot)`);
  const kinds = report.steps.map((x) => x.kind);
  const order = ['request_draw', 'open_round', 'delegate_market', 'release_clue', 'close_market', 'finalize_close', 'reveal', 'undelegate_positions'];
  const firstAt = order.map((k) => kinds.indexOf(k as never));
  if (firstAt.some((i) => i < 0) || firstAt.some((v, i) => i > 0 && v < firstAt[i - 1]!)) {
    problem([{ check: 'keeper steps', detail: `unexpected order: ${kinds.join(', ')}` }]);
  }
  const infosBack = await base.getMultipleAccountsInfo(traders.map((t) => t.position));
  if (!infosBack.every((i) => i?.owner.toBase58() === PROGRAM_ID.toBase58())) problem([{ check: 'positions back', detail: 'some Positions are still delegated after the keeper finished' }]);

  // ---- 5. verify what landed on Solana
  step('5. verify the committed state');
  const baseMarket = (await (baseProg.account as any).market.fetch(marketPda)) as MarketAcc;
  const bm = asMarket(baseMarket);
  if (!('closed' in baseMarket.state)) problem([{ check: 'market state', detail: `expected Closed, got ${JSON.stringify(baseMarket.state)}` }]);
  problem(sameMarket(asMarket(erMarketBefore), bm));
  const basePositions: ReturnType<typeof asPosition>[] = [];
  for (const t of traders) {
    const bp = asPosition((await (baseProg.account as any).position.fetch(t.position)) as PositionAcc);
    basePositions.push(bp);
    problem(samePosition(t.kp.publicKey.toBase58().slice(0, 6), erPositions.get(t.kp.publicKey.toBase58())!, bp));
  }
  problem(conservation(bm, basePositions, totalDeposited));
  problem(poolMatchesLmsr(bm, bUsdc));
  console.log(`Solana market: ${bm.trades} trades, q = [${bm.q.map((x) => Number(x) / 1e6).join(', ')}], pool ${Number(bm.collected) / 1e6} USDC, fees ${Number(bm.fees) / 1e6} USDC`);

  // ---- 6. claim (finalize and reveal were done by the keeper)
  step('6. claim');
  const settled = (await (baseProg.account as any).round.fetch(roundPda)) as { winner: number; state: Record<string, unknown> };
  console.log(`revealed: suspect ${settled.winner} is the culprit; round state ${Object.keys(settled.state)[0]}`);

  let paid = 0n;
  await pool(traders, CONCURRENCY, async (t, i) => {
    const before = (await getAccount(base, t.usdc)).amount;
    const prog = program(base, t.kp);
    await sendBase(base, [t.kp], [
      await build(prog, 'claim', [], { player: t.kp.publicKey, round: roundPda, vault: vaultPda, playerUsdc: t.usdc, position: t.position, receipt: t.receipt, tokenProgram: TOKEN_PROGRAM_ID }),
    ]);
    const got = (await getAccount(base, t.usdc)).amount - before;
    const expected = basePositions[i]!.cash + basePositions[i]!.shares[settled.winner]! * 1n;
    if (got !== expected) problem([{ check: 'claim amount', detail: `${t.kp.publicKey.toBase58()}: paid ${got}, expected ${expected}` }]);
    paid += got;
  });
  await sendBase(base, [admin], [
    await build(baseProg, 'collectFees', [], { config: configPda, round: roundPda, vault: vaultPda, treasury, tokenProgram: TOKEN_PROGRAM_ID }),
  ]);
  const vaultLeft = (await getAccount(base, vaultPda)).amount;
  const treasuryAfter = (await getAccount(base, treasury)).amount;
  const seed = big((await (baseProg.account as any).round.fetch(roundPda)).seedAmount);
  const houseLeftover = seed + bm.collected - bm.q[settled.winner]!;
  console.log(`players were paid ${Number(paid) / 1e6} USDC; vault holds ${Number(vaultLeft) / 1e6}; house leftover should be ${Number(houseLeftover) / 1e6}`);
  if (vaultLeft !== houseLeftover) problem([{ check: 'house leftover', detail: `vault ${vaultLeft} vs seed + collected - q[winner] = ${houseLeftover}` }]);
  const houseNet = treasuryAfter - treasuryBefore;
  console.log(`house result for this round: ${Number(houseNet) / 1e6} USDC (fees ${Number(bm.fees) / 1e6}, before the sweep returns the leftover)`);
  if (houseNet !== -seed + bm.fees) problem([{ check: 'treasury', detail: `treasury moved ${houseNet}, expected ${-seed + bm.fees}` }]);

  // ---- result
  console.log('\n' + '='.repeat(60));
  if (problems.length) {
    console.log(`FAIL: ${problems.length} problem(s)`);
    for (const p of problems) console.log(` - [${p.check}] ${p.detail}`);
    process.exit(1);
  }
  console.log(
    `PASS: ${traders.length} traders, ${stats.ok} trades on the rollup (${stats.sessionOk} via session keys), final state committed to devnet and matches the ER; round settled and every USDC accounted for.`,
  );
}

main().catch((e) => {
  console.error('\nFAIL:', e instanceof Error ? e.stack ?? e.message : e);
  process.exit(1);
});
