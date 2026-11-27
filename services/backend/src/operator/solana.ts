/** The operator's Solana side: reads the program's state and sends the admin's transactions. */
import anchor, { AnchorProvider, Program, type Idl } from '@anchor-lang/core';
import { TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, type Signer, type TransactionInstruction } from '@solana/web3.js';
import { pdas } from '@lineup/shared/accounts';
import { SolanaCaseAdmin } from '../cases/chain';
import { listRounds, type RoundInfo } from '../indexer/solana';
import { runKeeper } from '../keeper/keeper';
import { SolanaChain } from '../keeper/solana';
import type { ChainStatus, OperatorChain } from './service';

// BN is a getter on the CommonJS module, so Node's ESM loader cannot see it as a named export.
const BN = anchor.BN;
type BN = InstanceType<typeof anchor.BN>;
type Ix = TransactionInstruction;
interface Builder {
  accountsPartial(a: Record<string, PublicKey | null>): Builder;
  instruction(): Promise<Ix>;
}
const big = (x: { toString(): string }) => BigInt(x.toString());
const wallet = (kp: Keypair) => ({ publicKey: kp.publicKey, signTransaction: async <T>(t: T) => t, signAllTransactions: async <T>(t: T[]) => t });

export class SolanaOperator extends SolanaCaseAdmin implements OperatorChain {
  private readonly ap: Program<Idl>;
  private readonly pd;
  private readonly op: { idl: Idl; base: Connection; er: Connection; admin: Keypair; cluster: string; scan?: Connection };

  constructor(
    o: { idl: Idl; base: Connection; er: Connection; admin: Keypair; cluster: string; scan?: Connection },
  ) {
    super({ idl: o.idl, connection: o.base, admin: o.admin });
    this.ap = new Program(o.idl, new AnchorProvider(o.base, wallet(o.admin) as never, { commitment: 'confirmed' }));
    this.pd = pdas(new PublicKey(o.idl.address));
    this.op = o;
  }

  private get acc() {
    return this.ap.account as unknown as Record<string, { fetch(k: PublicKey): Promise<any>; fetchNullable(k: PublicKey): Promise<any> }>;
  }

  private build(name: string, args: unknown[], accounts: Record<string, PublicKey | null>): Promise<Ix> {
    const m = (this.ap.methods as unknown as Record<string, ((...a: unknown[]) => Builder) | undefined>)[name];
    if (!m) throw new Error(`IDL has no instruction ${name}`);
    return m(...args).accountsPartial(accounts).instruction();
  }

  /** The public devnet RPC drops transactions under load, so rebroadcast until it lands, and retry with a fresh blockhash if it expires. */
  private async send(ix: Ix) {
    const { base, admin } = this.op;
    let lastErr: unknown;
    for (let attempt = 0; attempt < 4; attempt++) {
      const tx = new Transaction().add(ix);
      tx.feePayer = admin.publicKey;
      const { blockhash, lastValidBlockHeight } = await base.getLatestBlockhash('confirmed');
      tx.recentBlockhash = blockhash;
      tx.sign(admin as Signer);
      const raw = tx.serialize();
      const sig = await base.sendRawTransaction(raw, { preflightCommitment: 'confirmed', maxRetries: 0 });
      let expired = false;
      const resend = setInterval(() => void base.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }).catch(() => {}), 2000);
      try {
        const r = await base.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, 'confirmed');
        if (r.value.err) throw new Error(`transaction ${sig} failed: ${JSON.stringify(r.value.err)}`);
        return;
      } catch (e) {
        if (!/expired|block height exceeded/i.test((e as Error).message)) throw e;
        expired = true;
        lastErr = e;
      } finally {
        clearInterval(resend);
      }
      // Expired: make sure it did not land at the last moment before signing a new one.
      const st = await base.getSignatureStatus(sig, { searchTransactionHistory: true });
      if (expired && st.value && !st.value.err && st.value.confirmationStatus) return;
    }
    throw lastErr;
  }

  private async config() {
    return (await this.acc.config!.fetch(this.pd.config()[0])) as {
      admin: PublicKey;
      treasury: PublicKey;
      usdcMint: PublicKey;
      nextRoundId: BN;
      paused: boolean;
    };
  }

  private async tokenMicro(key: PublicKey) {
    try {
      return (await this.op.base.getTokenAccountBalance(key)).value.amount;
    } catch {
      return '0';
    }
  }

  async status(): Promise<ChainStatus> {
    const { base, admin } = this.op;
    const cfg = await this.config();
    const bond = await this.acc.bond!.fetchNullable(this.pd.bond()[0]);
    return {
      cluster: this.op.cluster,
      admin: admin.publicKey.toBase58(),
      sol: (await base.getBalance(admin.publicKey)) / 1e9,
      paused: cfg.paused,
      nextRoundId: Number(cfg.nextRoundId.toString()),
      treasuryMicro: await this.tokenMicro(cfg.treasury),
      bond: bond
        ? {
            perRoundMicro: big(bond.perRound).toString(),
            reservedMicro: big(bond.reserved).toString(),
            vaultMicro: await this.tokenMicro(this.pd.bondVault()[0]),
          }
        : null,
    };
  }

  async readPool(): Promise<Uint8Array[]> {
    const pool = await this.acc.casePool!.fetchNullable(this.pd.pool()[0]);
    return pool ? (pool.ids as number[][]).map((id) => Uint8Array.from(id)) : [];
  }

  rounds(): Promise<RoundInfo[]> {
    return listRounds(this.op.base, this.op.idl, Math.floor(Date.now() / 1000));
  }

  async createRound(startInSecs: number) {
    const { base, admin } = this.op;
    const cfg = await this.config();
    const roundId = big(cfg.nextRoundId);
    const [round] = this.pd.round(roundId);
    const chainNow = (await base.getBlockTime(await base.getSlot('confirmed'))) ?? Math.floor(Date.now() / 1000);
    const startTs = Math.max(chainNow, Math.floor(Date.now() / 1000)) + startInSecs;
    await this.send(
      await this.build('createRound', [new BN(startTs)], {
        admin: admin.publicKey,
        config: this.pd.config()[0],
        round,
        usdcMint: cfg.usdcMint,
        vault: this.pd.vault(round)[0],
        treasury: cfg.treasury,
        bond: this.pd.bond()[0],
        bondVault: this.pd.bondVault()[0],
        roundBond: this.pd.roundBond(round)[0],
        tokenProgram: TOKEN_PROGRAM_ID,
        systemProgram: SystemProgram.programId,
      }),
    );
    return { roundId: Number(roundId) };
  }

  async roundCase(roundId: number): Promise<Uint8Array | null> {
    const round = await this.acc.round!.fetch(this.pd.round(BigInt(roundId))[0]);
    const key = round.case as PublicKey;
    if (key.equals(PublicKey.default)) return null;
    const c = await this.acc.case!.fetch(key);
    return Uint8Array.from(c.caseId as number[]);
  }

  async roundClosed(roundId: number): Promise<boolean> {
    const round = await this.acc.round!.fetch(this.pd.round(BigInt(roundId))[0]);
    const state = Object.keys(round.state)[0]!;
    return state !== 'scheduled' && state !== 'open';
  }

  async fundBond(micro: bigint) {
    const { admin } = this.op;
    const cfg = await this.config();
    await this.send(
      await this.build('fundBond', [new BN(micro.toString())], {
        admin: admin.publicKey,
        config: this.pd.config()[0],
        from: getAssociatedTokenAddressSync(cfg.usdcMint, admin.publicKey),
        bondVault: this.pd.bondVault()[0],
        bond: this.pd.bond()[0],
        tokenProgram: TOKEN_PROGRAM_ID,
      }),
    );
  }

  async setPaused(paused: boolean) {
    await this.send(await this.build('setPaused', [paused], { admin: this.op.admin.publicKey, config: this.pd.config()[0] }));
  }

  async runKeeper(o: Parameters<OperatorChain['runKeeper']>[0]): Promise<string> {
    const chain = new SolanaChain({ idl: this.op.idl, base: this.op.base, er: this.op.er, keeper: this.op.admin, roundId: BigInt(o.roundId), scan: this.op.scan });
    const report = await runKeeper({
      chain,
      secrets: o.secrets,
      now: () => Math.floor(Date.now() / 1000),
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
      config: o.config,
      log: o.log,
    });
    return report.reason;
  }
}
