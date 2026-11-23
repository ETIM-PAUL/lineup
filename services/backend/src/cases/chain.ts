/** Solana side of the case service: `create_case` and reading Case accounts. */
import { AnchorProvider, Program, type Idl } from '@anchor-lang/core';
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, type Signer } from '@solana/web3.js';
import { pdas } from '@lineup/shared/accounts';
import type { CaseAdmin, OnchainCase } from './sealing';

const wallet = (kp: Keypair) => ({ publicKey: kp.publicKey, signTransaction: async <T>(t: T) => t, signAllTransactions: async <T>(t: T[]) => t });

export class SolanaCaseAdmin implements CaseAdmin {
  private readonly prog: Program<Idl>;
  private readonly P;
  constructor(
    private readonly o: { idl: Idl; connection: Connection; admin: Keypair },
  ) {
    this.prog = new Program(o.idl, new AnchorProvider(o.connection, wallet(o.admin) as never, { commitment: 'confirmed' }));
    this.P = pdas(new PublicKey(o.idl.address));
  }

  /** The admin recorded in the program's Config. The case service uses it to refuse to run with that key. */
  async adminKey(): Promise<PublicKey> {
    return (await (this.prog.account as any).config.fetch(this.P.config()[0])).admin as PublicKey;
  }

  async fetchCase(caseId16: Uint8Array): Promise<OnchainCase | null> {
    const a = await (this.prog.account as any).case.fetchNullable(this.P.case(caseId16)[0]);
    if (!a) return null;
    return {
      culpritCommit: Uint8Array.from(a.culpritCommit),
      clueCommits: (a.clueCommits as number[][]).map((h) => Uint8Array.from(h)),
      status: Object.keys(a.status)[0] as OnchainCase['status'],
    };
  }

  /** The instruction as built for a given admin, exposed so it can be checked offline against the IDL. */
  async createCaseIx(caseId16: Uint8Array, culprit: Uint8Array, clues: Uint8Array[]) {
    const m = (this.prog.methods as any).createCase(Array.from(caseId16), Array.from(culprit), clues.map((h) => Array.from(h)));
    return m
      .accountsPartial({
        admin: this.o.admin.publicKey,
        config: this.P.config()[0],
        case: this.P.case(caseId16)[0],
        pool: this.P.pool()[0],
        systemProgram: SystemProgram.programId,
      })
      .instruction();
  }

  async createCase(caseId16: Uint8Array, culprit: Uint8Array, clues: Uint8Array[]): Promise<void> {
    const { connection: c, admin } = this.o;
    const tx = new Transaction().add(await this.createCaseIx(caseId16, culprit, clues));
    tx.feePayer = admin.publicKey;
    const { blockhash, lastValidBlockHeight } = await c.getLatestBlockhash('confirmed');
    tx.recentBlockhash = blockhash;
    tx.sign(admin as Signer);
    const sig = await c.sendRawTransaction(tx.serialize(), { preflightCommitment: 'confirmed' });
    const r = await c.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, 'confirmed');
    if (r.value.err) throw new Error(`create_case ${sig} failed: ${JSON.stringify(r.value.err)}`);
  }
}
