/**
 * The leaderboard and profile numbers, as a pure reducer over game events. Nothing here touches the network, so the
 * rules can be tested with plain events.
 *
 * Definitions
 *  - Profit is realised: payout minus deposit, counted when a player claims. A round nobody claims counts for nothing.
 *  - Solved: the player held shares of the culprit at close (`culpritShares > 0` on the Claimed event).
 *  - Streak: consecutive claimed rounds solved, oldest to newest. A loss resets it, a refund is ignored.
 *  - Daily: claims whose block time falls in the same UTC day as `now`.
 */
import type { GameEvent } from './events';

export interface Stamp {
  signature: string;
  /** Position of the event inside its transaction. */
  index: number;
  /** Unix seconds of the block. */
  blockTime: number;
}

export interface RoundResult {
  round: string;
  deposit: bigint;
  payout: bigint;
  solved: boolean;
  at: number;
}

export interface CaseFileRecord {
  asset: string;
  round: string;
  variant: number;
  at: number;
}

interface Player {
  results: Map<string, RoundResult>;
  refunds: Set<string>;
  caseFiles: CaseFileRecord[];
}

export interface IndexSnapshot {
  applied: string[];
  players: [string, { results: [string, RoundResult][]; refunds: string[]; caseFiles: CaseFileRecord[] }][];
  winners: [string, number][];
}

export interface Row {
  rank: number;
  wallet: string;
  solved: number;
  played: number;
  /** Micro-USDC. */
  profit: bigint;
  streak: number;
}

export interface Profile {
  wallet: string;
  played: number;
  solved: number;
  profit: bigint;
  streak: number;
  bestStreak: number;
  rank: number | null;
  caseFiles: CaseFileRecord[];
  recent: RoundResult[];
}

const DAY = 86_400;
export const utcDay = (t: number) => Math.floor(t / DAY);

export class GameIndex {
  private players = new Map<string, Player>();
  private winners = new Map<string, number>();
  private applied = new Set<string>();

  private player(w: string): Player {
    let p = this.players.get(w);
    if (!p) this.players.set(w, (p = { results: new Map(), refunds: new Set(), caseFiles: [] }));
    return p;
  }

  /** Applies one event. Returns false if it was already applied (a replayed transaction). */
  apply(e: GameEvent, at: Stamp): boolean {
    const id = `${at.signature}:${at.index}`;
    if (this.applied.has(id)) return false;
    this.applied.add(id);
    switch (e.name) {
      case 'Claimed': {
        const p = this.player(e.owner);
        p.results.set(e.round, { round: e.round, deposit: e.deposit, payout: e.payout, solved: e.culpritShares > 0n, at: at.blockTime });
        break;
      }
      case 'Refunded':
        this.player(e.owner).refunds.add(e.round);
        break;
      case 'CaseFileMinted':
        this.player(e.owner).caseFiles.push({ asset: e.asset, round: e.round, variant: e.variant, at: at.blockTime });
        break;
      case 'CaseRevealed':
        this.winners.set(e.round, e.culprit);
        break;
      case 'Joined':
        this.player(e.owner); // known to the index from the moment they join, so a profile exists before the first claim
        break;
    }
    return true;
  }

  private stats(p: Player, fromDay?: number) {
    const results = [...p.results.values()].filter((r) => fromDay === undefined || utcDay(r.at) === fromDay).sort((a, b) => a.at - b.at || a.round.localeCompare(b.round));
    let profit = 0n;
    let solved = 0;
    let run = 0;
    let best = 0;
    for (const r of results) {
      profit += r.payout - r.deposit;
      if (r.solved) {
        solved++;
        run++;
        best = Math.max(best, run);
      } else run = 0;
    }
    return { results, profit, solved, streak: run, bestStreak: best, played: results.length };
  }

  /** Ranked by profit, then cases solved, then wallet so the order is stable. Players with no claim in the period are left out. */
  leaderboard(period: 'daily' | 'all', now: number, limit = 100): Row[] {
    const day = period === 'daily' ? utcDay(now) : undefined;
    const rows = [...this.players.entries()]
      .map(([wallet, p]) => ({ wallet, ...this.stats(p, day) }))
      .filter((r) => r.played > 0)
      .sort((a, b) => (a.profit === b.profit ? (a.solved === b.solved ? a.wallet.localeCompare(b.wallet) : b.solved - a.solved) : a.profit > b.profit ? -1 : 1));
    return rows.slice(0, limit).map((r, i) => ({ rank: i + 1, wallet: r.wallet, solved: r.solved, played: r.played, profit: r.profit, streak: r.streak }));
  }

  /** Rank among all players with at least one claim (all-time). */
  rankOf(wallet: string, now: number): number | null {
    return this.leaderboard('all', now, Number.MAX_SAFE_INTEGER).find((r) => r.wallet === wallet)?.rank ?? null;
  }

  profile(wallet: string, now: number): Profile | null {
    const p = this.players.get(wallet);
    if (!p) return null;
    const s = this.stats(p);
    return {
      wallet,
      played: s.played,
      solved: s.solved,
      profit: s.profit,
      streak: s.streak,
      bestStreak: s.bestStreak,
      rank: this.rankOf(wallet, now),
      caseFiles: [...p.caseFiles].sort((a, b) => b.at - a.at),
      recent: [...s.results].reverse().slice(0, 20),
    };
  }

  winnerOf(round: string): number | null {
    return this.winners.get(round) ?? null;
  }

  size() {
    return this.players.size;
  }

  toJSON(): IndexSnapshot {
    return {
      applied: [...this.applied],
      players: [...this.players].map(([w, p]) => [w, { results: [...p.results].map(([k, v]) => [k, { ...v, deposit: v.deposit, payout: v.payout }]), refunds: [...p.refunds], caseFiles: p.caseFiles }]),
      winners: [...this.winners],
    };
  }

  static from(s: IndexSnapshot): GameIndex {
    const g = new GameIndex();
    g.applied = new Set(s.applied);
    g.winners = new Map(s.winners);
    for (const [w, p] of s.players) {
      g.players.set(w, {
        results: new Map(p.results.map(([k, v]) => [k, { ...v, deposit: BigInt(v.deposit), payout: BigInt(v.payout) }])),
        refunds: new Set(p.refunds),
        caseFiles: p.caseFiles,
      });
    }
    return g;
  }
}

/** JSON cannot carry bigint, so snapshots go through strings. */
export const stringify = (s: IndexSnapshot) => JSON.stringify(s, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
