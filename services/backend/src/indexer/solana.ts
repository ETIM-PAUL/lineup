import { BorshAccountsCoder, type Idl } from '@anchor-lang/core';
import { Connection, PublicKey } from '@solana/web3.js';
import type { ChainSource } from './tail';

/** The indexer's Solana reader. Only the base layer is read: Joined, Claimed, CaseRevealed and the rest happen there. */
export class SolanaSource implements ChainSource {
  constructor(
    private readonly connection: Connection,
    private readonly programId: PublicKey,
    /** Most history read on a first run. */
    private readonly backfillMax = 5_000,
  ) {}

  async signaturesAfter(after: string | null, limit: number): Promise<string[]> {
    const all: string[] = [];
    let before: string | undefined;
    // Page backward from the newest until we reach `after` (or the backfill cap), then keep the oldest `limit`.
    for (;;) {
      const page = await this.connection.getSignaturesForAddress(this.programId, { before, until: after ?? undefined, limit: 1_000 }, 'confirmed');
      for (const s of page) if (!s.err) all.push(s.signature);
      if (page.length < 1_000 || (after === null && all.length >= this.backfillMax)) break;
      before = page[page.length - 1]!.signature;
    }
    // `all` is newest first; the oldest `limit` are at its end.
    return all.slice(Math.max(0, all.length - limit));
  }

  async transaction(signature: string) {
    const tx = await this.connection.getTransaction(signature, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' });
    if (!tx || !tx.meta || tx.blockTime == null) return null;
    return { logs: tx.meta.logMessages ?? [], blockTime: tx.blockTime };
  }
}

export interface RoundInfo {
  round: string;
  roundId: number;
  state: string;
  startTs: number;
  endTs: number;
  players: number;
  winner: number | null;
  /** upcoming, live or finished, from the clock and the state. */
  status: 'upcoming' | 'live' | 'finished';
}

const camel = (k: string) => k.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());

export function classify(state: string, startTs: number, endTs: number, now: number): RoundInfo['status'] {
  if (state === 'revealed' || state === 'settled' || state === 'refund' || state === 'closed') return 'finished';
  if (now >= endTs) return 'finished';
  if (now < startTs) return 'upcoming';
  return state === 'open' ? 'live' : 'upcoming';
}

/** Round accounts, newest first. A Round is 193 bytes, so one filtered read lists them all. */
export async function listRounds(connection: Connection, idl: Idl, now: number, limit = 20): Promise<RoundInfo[]> {
  const coder = new BorshAccountsCoder(idl);
  const rows = await connection.getProgramAccounts(new PublicKey(idl.address), { filters: [{ dataSize: 193 }] });
  return rows
    .flatMap((r) => {
      try {
        const d = Object.fromEntries(Object.entries(coder.decode('Round', r.account.data) as Record<string, unknown>).map(([k, v]) => [camel(k), v])) as Record<string, any>;
        const state = Object.keys(d.state)[0]!.toLowerCase();
        const startTs = Number(d.startTs.toString());
        const endTs = Number(d.endTs.toString());
        const w = d.winner as number;
        return [{ round: r.pubkey.toBase58(), roundId: Number(d.roundId.toString()), state, startTs, endTs, players: d.players as number, winner: w === 255 ? null : w, status: classify(state, startTs, endTs, now) }];
      } catch {
        return []; // an account of the right size that is not a Round
      }
    })
    .sort((a, b) => b.roundId - a.roundId)
    .slice(0, limit);
}
