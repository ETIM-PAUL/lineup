import { BorshAccountsCoder, type Idl } from '@anchor-lang/core';
import { Connection, PublicKey } from '@solana/web3.js';
import { pdas } from '@lineup/shared/accounts';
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
    const tx = await this.connection.getTransaction(signature, { maxSupportedTransactionVersion: 1, commitment: 'confirmed' });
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

/**
 * Round accounts, newest first. Round ids count up from 1 and each Round lives at a fixed address, so the newest
 * `limit` are read by address. That avoids `getProgramAccounts`, which most free RPC plans refuse.
 */
export async function listRounds(connection: Connection, idl: Idl, now: number, limit = 20): Promise<RoundInfo[]> {
  const coder = new BorshAccountsCoder(idl);
  const programId = new PublicKey(idl.address);
  const P = pdas(programId);
  const cfg = await connection.getAccountInfo(P.config()[0]);
  if (!cfg) return [];
  const decodedCfg = Object.fromEntries(Object.entries(coder.decode('Config', cfg.data) as Record<string, unknown>).map(([k, v]) => [camel(k), v])) as Record<string, any>;
  const next = Number(decodedCfg.nextRoundId.toString());
  const ids = Array.from({ length: Math.max(0, Math.min(limit, next - 1)) }, (_, i) => next - 1 - i);
  if (ids.length === 0) return [];
  const keys = ids.map((id) => P.round(BigInt(id))[0]);
  const infos = await connection.getMultipleAccountsInfo(keys);
  return infos.flatMap((info, i) => {
    if (!info) return [];
    try {
      const d = Object.fromEntries(Object.entries(coder.decode('Round', info.data) as Record<string, unknown>).map(([k, v]) => [camel(k), v])) as Record<string, any>;
      const state = Object.keys(d.state)[0]!.toLowerCase();
      const startTs = Number(d.startTs.toString());
      const endTs = Number(d.endTs.toString());
      const w = d.winner as number;
      return [{ round: keys[i]!.toBase58(), roundId: Number(d.roundId.toString()), state, startTs, endTs, players: d.players as number, winner: w === 255 ? null : w, status: classify(state, startTs, endTs, now) }];
    } catch {
      return [];
    }
  });
}
