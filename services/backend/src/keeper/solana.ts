/**
 * The keeper's view of Solana and the MagicBlock rollup. Implements `Chain` for one round.
 *
 * Only the keeper key signs here, and every instruction it sends is permissionless on chain:
 * request_case_draw, open_round, delegate_market, release_clue, close_market, finalize_close and
 * undelegate_position (after the end) can be called by anyone. `reveal` is permissionless too, but
 * only someone who holds the culprit and salt can pass its hash check.
 */
import { AnchorProvider, Program, type Idl } from '@anchor-lang/core';
import { DELEGATION_PROGRAM_ID, MAGIC_CONTEXT_ID, MAGIC_PROGRAM_ID } from '@magicblock-labs/ephemeral-rollups-sdk';
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  type Signer,
  type TransactionInstruction,
} from '@solana/web3.js';
import { pdas } from '@lineup/shared/accounts';
import type { Action, MarketPlace, RoundStatus, Snapshot } from './decide';
import type { Chain, Secret } from './keeper';

type Ix = TransactionInstruction;
type Acc = Record<string, PublicKey | null>;
interface Builder {
  accountsPartial(a: Acc): Builder;
  instruction(): Promise<Ix>;
}

export const VRF_PROGRAM = new PublicKey('Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz');
export const VRF_DEFAULT_QUEUE = new PublicKey('Cuj97ggrhhidhbu39TijNVqE74xvKJ69gDervRUXAxGh');
const SLOT_HASHES = new PublicKey('SysvarS1otHashes111111111111111111111111111');
const DELEGATION = new PublicKey(DELEGATION_PROGRAM_ID);

const wallet = (kp: Keypair) => ({
  publicKey: kp.publicKey,
  signTransaction: async <T>(tx: T) => tx,
  signAllTransactions: async <T>(txs: T[]) => txs,
});

export interface SolanaChainOptions {
  idl: Idl;
  base: Connection;
  er: Connection;
  keeper: Keypair;
  roundId: bigint;
  /** Where the one `getProgramAccounts` scan (after the reveal) is sent. Defaults to `base`. Many free RPC plans refuse that call. */
  scan?: Connection;
}

export class SolanaChain implements Chain {
  readonly programId: PublicKey;
  private readonly P;
  private readonly baseProg: Program<Idl>;
  private readonly erProg: Program<Idl>;
  readonly round: PublicKey;
  private readonly config: PublicKey;
  private erHashCache: { hash: string; at: number } | null = null;

  constructor(private readonly o: SolanaChainOptions) {
    this.programId = new PublicKey(o.idl.address);
    this.P = pdas(this.programId);
    this.baseProg = new Program(o.idl, new AnchorProvider(o.base, wallet(o.keeper) as never, { commitment: 'confirmed' }));
    this.erProg = new Program(o.idl, new AnchorProvider(o.er, wallet(o.keeper) as never, { commitment: 'confirmed' }));
    this.round = this.P.round(o.roundId)[0];
    this.config = this.P.config()[0];
  }

  private build(p: Program<Idl>, name: string, args: unknown[], accounts: Acc): Promise<Ix> {
    const m = (p.methods as unknown as Record<string, ((...a: unknown[]) => Builder) | undefined>)[name];
    if (!m) throw new Error(`IDL has no instruction ${name}`);
    return m(...args).accountsPartial(accounts).instruction();
  }

  // ------------------------------------------------------------ reads

  async snapshot(): Promise<Snapshot> {
    const { base, er } = this.o;
    const acc = this.baseProg.account as unknown as Record<string, { fetch(k: PublicKey): Promise<any>; fetchNullable(k: PublicKey): Promise<any> }>;
    const round = await acc.round!.fetch(this.round);
    const status = Object.keys(round.state)[0] as RoundStatus;
    const draw = await acc.draw!.fetchNullable(this.P.draw(this.round)[0]);
    const drawStatus = draw ? (Object.keys(draw.state)[0] === 'drawn' ? 'drawn' : 'requested') : 'none';

    const marketKey = this.P.market(this.round)[0];
    const info = await base.getAccountInfo(marketKey);
    let place: MarketPlace = 'missing';
    let trading = true;
    let nextClue = 0;
    if (info) {
      if (info.owner.equals(DELEGATION)) {
        place = 'rollup';
        const live = await (this.erProg.account as any).market.fetchNullable(marketKey);
        if (live) {
          trading = Object.keys(live.state)[0] === 'trading';
          nextClue = live.nextClue;
        }
      } else {
        place = 'base';
        const m = await acc.market!.fetch(marketKey);
        trading = Object.keys(m.state)[0] === 'trading';
        nextClue = m.nextClue;
      }
    }

    // Only a revealed round still has Positions to bring back, so the scan (which free RPC plans often refuse) runs only then.
    // Receipts stay on Solana, so they list every player; a Position is on the rollup while the delegation program owns it.
    let positionsOnRollup: string[] = [];
    if (status === 'revealed') {
      const receipts = await (this.o.scan ?? base).getProgramAccounts(this.programId, {
        filters: [{ memcmp: { offset: 8, bytes: this.round.toBase58() } }, { dataSize: 82 }],
      });
      const owners = receipts.map((r) => new PublicKey(r.account.data.subarray(40, 72)));
      const positions = owners.map((o) => this.P.position(this.round, o)[0]);
      const infos = positions.length ? await base.getMultipleAccountsInfo(positions) : [];
      positionsOnRollup = positions.filter((_, i) => infos[i]?.owner.equals(DELEGATION)).map((p) => p.toBase58());
    }

    return {
      round: { status, startTs: Number(round.startTs), endTs: Number(round.endTs) },
      draw: drawStatus,
      market: { place, trading, nextClue },
      positionsOnRollup,
    };
  }

  // ------------------------------------------------------------ writes

  async exec(a: Exclude<Action, { kind: 'wait' } | { kind: 'done' }>, secret?: Secret): Promise<void> {
    const kp = this.o.keeper;
    const market = this.P.market(this.round)[0];
    switch (a.kind) {
      case 'request_draw':
        return void (await this.sendBase([
          await this.build(this.baseProg, 'requestCaseDraw', [Math.floor(Math.random() * 256)], {
            payer: kp.publicKey,
            round: this.round,
            pool: this.P.pool()[0],
            draw: this.P.draw(this.round)[0],
            oracleQueue: VRF_DEFAULT_QUEUE,
            slotHashes: SLOT_HASHES,
            programIdentity: PublicKey.findProgramAddressSync([Buffer.from('identity')], this.programId)[0],
            vrfProgram: VRF_PROGRAM,
            systemProgram: SystemProgram.programId,
          }),
        ]));
      case 'open_round': {
        const draw = await (this.baseProg.account as any).draw.fetch(this.P.draw(this.round)[0]);
        return void (await this.sendBase([
          await this.build(this.baseProg, 'openRound', [], {
            payer: kp.publicKey,
            config: this.config,
            round: this.round,
            draw: this.P.draw(this.round)[0],
            case: this.P.case(Uint8Array.from(draw.caseId))[0],
            market,
            systemProgram: SystemProgram.programId,
          }),
        ]));
      }
      case 'delegate_market':
        return void (await this.sendBase([
          await this.build(this.baseProg, 'delegateMarket', [], {
            payer: kp.publicKey,
            round: this.round,
            market,
            ...this.delegationAccounts(market, 'Market'),
          }),
        ]));
      case 'release_clue': {
        if (secret?.kind !== 'clue') throw new Error('release_clue needs the clue secret');
        return void (await this.sendEr([
          await this.build(this.erProg, 'releaseClue', [a.index, secret.text, Array.from(secret.salt)], { market }),
        ]));
      }
      case 'close_market':
        return void (await this.sendEr([
          await this.build(this.erProg, 'closeMarket', [], {
            payer: kp.publicKey,
            market,
            magicProgram: MAGIC_PROGRAM_ID,
            magicContext: MAGIC_CONTEXT_ID,
          }),
        ]));
      case 'finalize_close':
        return void (await this.sendBase([
          await this.build(this.baseProg, 'finalizeClose', [], { round: this.round, market, config: this.config }),
        ]));
      case 'reveal': {
        if (secret?.kind !== 'culprit') throw new Error('reveal needs the culprit secret');
        const r = await (this.baseProg.account as any).round.fetch(this.round);
        return void (await this.sendBase([
          await this.build(this.baseProg, 'reveal', [secret.culprit, Array.from(secret.salt)], {
            config: this.config,
            case: r.case as PublicKey,
            round: this.round,
            bond: this.P.bond()[0],
            roundBond: this.P.roundBond(this.round)[0],
          }),
        ]));
      }
      case 'undelegate_positions': {
        for (const key of a.positions) {
          await this.sendEr([
            await this.build(this.erProg, 'undelegatePosition', [], {
              payer: kp.publicKey,
              position: new PublicKey(key),
              sessionToken: null,
              magicProgram: MAGIC_PROGRAM_ID,
              magicContext: MAGIC_CONTEXT_ID,
            }),
          ]);
        }
        return;
      }
    }
  }

  private delegationAccounts(pda: PublicKey, suffix: 'Market' | 'Position'): Acc {
    const rec = PublicKey.findProgramAddressSync([Buffer.from('delegation'), pda.toBuffer()], DELEGATION)[0];
    const meta = PublicKey.findProgramAddressSync([Buffer.from('delegation-metadata'), pda.toBuffer()], DELEGATION)[0];
    const buf = PublicKey.findProgramAddressSync([Buffer.from('buffer'), pda.toBuffer()], this.programId)[0];
    return {
      [`buffer${suffix}`]: buf,
      [`delegationRecord${suffix}`]: rec,
      [`delegationMetadata${suffix}`]: meta,
      ownerProgram: this.programId,
      delegationProgram: DELEGATION,
      systemProgram: SystemProgram.programId,
    };
  }

  /** The public devnet RPC drops transactions under load, so rebroadcast until it lands, and retry with a fresh blockhash if it expires. */
  private async sendBase(ixs: Ix[]): Promise<string> {
    const { base, keeper } = this.o;
    let lastErr: unknown;
    for (let attempt = 0; attempt < 4; attempt++) {
      const tx = new Transaction().add(...ixs);
      tx.feePayer = keeper.publicKey;
      const { blockhash, lastValidBlockHeight } = await base.getLatestBlockhash('confirmed');
      tx.recentBlockhash = blockhash;
      tx.sign(keeper as Signer);
      const raw = tx.serialize();
      const sig = await base.sendRawTransaction(raw, { preflightCommitment: 'confirmed', maxRetries: 0 });
      const resend = setInterval(() => void base.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }).catch(() => {}), 2000);
      try {
        const r = await base.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, 'confirmed');
        if (r.value.err) throw new Error(`base tx ${sig} failed: ${JSON.stringify(r.value.err)}`);
        return sig;
      } catch (e) {
        if (!/expired|block height exceeded/i.test((e as Error).message)) throw e;
        lastErr = e;
      } finally {
        clearInterval(resend);
      }
      // Expired: make sure it did not land at the last moment before signing a new one.
      const st = await base.getSignatureStatus(sig, { searchTransactionHistory: true });
      if (st.value && !st.value.err && st.value.confirmationStatus) return sig;
    }
    throw lastErr;
  }

  private async sendEr(ixs: Ix[]): Promise<string> {
    const { er, keeper } = this.o;
    const tx = new Transaction().add(...ixs);
    tx.feePayer = keeper.publicKey;
    if (!this.erHashCache || Date.now() - this.erHashCache.at > 20_000) {
      this.erHashCache = { hash: (await er.getLatestBlockhash()).blockhash, at: Date.now() };
    }
    tx.recentBlockhash = this.erHashCache.hash;
    tx.sign(keeper as Signer);
    const sig = await er.sendRawTransaction(tx.serialize(), { skipPreflight: true });
    for (let i = 0; i < 80; i++) {
      const s = (await er.getSignatureStatuses([sig])).value[0];
      if (s?.err) throw new Error(`ER tx ${sig} failed: ${JSON.stringify(s.err)}`);
      if (s && (s.confirmationStatus === 'confirmed' || s.confirmationStatus === 'finalized')) return sig;
      await new Promise((r) => setTimeout(r, 400));
    }
    throw new Error(`ER tx ${sig} not confirmed in 32 s`);
  }
}

