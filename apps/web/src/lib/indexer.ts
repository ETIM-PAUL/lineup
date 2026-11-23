import { CASE_SERVICE_URL } from "./live/config";

/** Where the leaderboard, profile and lobby data come from: the backend's indexer, normally the case service itself. */
export const INDEXER_URL = process.env.NEXT_PUBLIC_INDEXER_URL ?? CASE_SERVICE_URL;

export interface BoardRow {
  rank: number;
  wallet: string;
  solved: number;
  played: number;
  /** USDC with two decimals, for example "28.60" or "-0.50". */
  profit: string;
  streak: number;
}
export interface Board {
  period: "daily" | "all";
  updatedAt: number;
  rows: BoardRow[];
}
export interface ProfileData {
  wallet: string;
  played: number;
  solved: number;
  profit: string;
  streak: number;
  bestStreak: number;
  rank: number | null;
  caseFiles: { asset: string; round: string; variant: number; at: number }[];
  recent: { round: string; solved: boolean; deposit: string; payout: string; profit: string; at: number }[];
}
export interface RoundRow {
  round: string;
  roundId: number;
  state: string;
  startTs: number;
  endTs: number;
  players: number;
  winner: number | null;
  status: "upcoming" | "live" | "finished";
}

export class IndexerUnavailable extends Error {}

async function get<T>(path: string, f: typeof fetch = fetch, base: string = INDEXER_URL): Promise<T | null> {
  if (!base) throw new IndexerUnavailable("No indexer is configured.");
  let r: Response;
  try {
    r = await f(`${base}${path}`);
  } catch {
    throw new IndexerUnavailable("Could not reach the leaderboard service.");
  }
  if (r.status === 404) return null;
  if (!r.ok) throw new IndexerUnavailable("The leaderboard service had a problem. Try again in a moment.");
  return (await r.json()) as T;
}

export const fetchLeaderboard = (period: "daily" | "all", f?: typeof fetch, base?: string) => get<Board>(`/leaderboard?period=${period}&limit=50`, f, base);
export const fetchProfile = (wallet: string, f?: typeof fetch, base?: string) => get<ProfileData>(`/profile/${encodeURIComponent(wallet)}`, f, base);
export const fetchRounds = async (f?: typeof fetch, base?: string) => (await get<{ now: number; rounds: RoundRow[] }>("/rounds", f, base)) ?? { now: 0, rounds: [] };

export const shortWallet = (w: string) => (w.length > 10 ? `${w.slice(0, 4)}…${w.slice(-4)}` : w);
export const VARIANT_LABEL = ["Plain file", "Early read", "Close call"] as const;

/** Signed money string to a number for display logic ("-0.50" is a loss). */
export const isLoss = (usdc: string) => usdc.startsWith("-");
export const moneyText = (usdc: string) => `${isLoss(usdc) ? "-" : ""}$${usdc.replace("-", "")}`;
