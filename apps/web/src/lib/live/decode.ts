import { BorshAccountsCoder, type Idl } from "@anchor-lang/core";
import idl from "./lineup.idl.json";

const coder = new BorshAccountsCoder(idl as unknown as Idl);

const camel = (k: string) => {
  const c = k.replace(/_([a-z0-9])/g, (_, x: string) => x.toUpperCase());
  return c[0]!.toLowerCase() + c.slice(1);
};
const isPlain = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && Object.getPrototypeOf(v) === Object.prototype;

/**
 * The coder is given the raw IDL, which names fields in snake_case and enum variants in PascalCase (`first_buy_t`,
 * `{ Open: {} }`). The rest of the app uses camelCase (`firstBuyT`, `{ open: {} }`), so convert once, here.
 * Numbers (BN), keys (PublicKey) and bytes are left alone.
 */
export function fromIdl(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(fromIdl);
  if (isPlain(v)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [camel(k), fromIdl(x)]));
  return v;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const decode = (name: string, data: Uint8Array) => fromIdl(coder.decode(name, Buffer.from(data))) as Record<string, any>;
const USDC = 1_000_000;
const n = (x: { toString(): string }) => Number(x.toString());
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const key = (o: any) => Object.keys(o)[0]!;

/** Onchain amounts have 6 decimals. Shares and USDC use the same unit, so one divisor does both. */
export interface LiveMarket {
  round: string;
  caseId: Uint8Array;
  trading: boolean;
  bUsdc: number;
  feeBps: number;
  minTrade: number;
  maxTrade: number;
  startTs: number;
  endTs: number;
  pauseUntil: number;
  /** Whole shares outstanding per suspect id. */
  q: number[];
  nextClue: number;
  /** The text of every released clue, in order. */
  clues: string[];
  trades: number;
}

export interface LivePosition {
  owner: string;
  cash: number;
  shares: number[];
  /** Total cost basis per suspect, in USDC. */
  cost: number[];
  firstBuyT: (number | null)[];
  trades: number;
}

export interface LiveRound {
  roundId: number;
  state: "scheduled" | "open" | "closed" | "revealed" | "refund" | "settled";
  startTs: number;
  endTs: number;
  winner: number | null;
  players: number;
  /** Final outstanding shares per suspect id, copied from the Market at close. */
  finalQ: number[];
  /** The Case account this round plays. */
  caseKey: string;
}

export function parseMarket(data: Uint8Array): LiveMarket {
  const m = decode("Market", data);
  const released = Math.min(m.nextClue as number, 8);
  const dec = new TextDecoder();
  return {
    round: m.round.toBase58(),
    caseId: Uint8Array.from(m.caseId),
    trading: key(m.state) === "trading",
    bUsdc: n(m.bUsdc) / USDC,
    feeBps: m.feeBps,
    minTrade: n(m.minTrade) / USDC,
    maxTrade: n(m.maxTrade) / USDC,
    startTs: n(m.startTs),
    endTs: n(m.endTs),
    pauseUntil: n(m.pauseUntil),
    q: (m.q as unknown[]).map((x) => n(x as never) / USDC),
    nextClue: m.nextClue,
    clues: Array.from({ length: released }, (_, i) => dec.decode(Uint8Array.from((m.clueText[i] as number[]).slice(0, m.clueLen[i])))),
    trades: m.trades,
  };
}

export function parsePosition(data: Uint8Array): LivePosition {
  const p = decode("Position", data);
  return {
    owner: p.owner.toBase58(),
    cash: n(p.cash) / USDC,
    shares: (p.shares as unknown[]).map((x) => n(x as never) / USDC),
    cost: (p.cost as unknown[]).map((x) => n(x as never) / USDC),
    firstBuyT: (p.firstBuyT as number[]).map((t) => (t === 0xffffffff ? null : t)),
    trades: p.trades,
  };
}

export function parseRound(data: Uint8Array): LiveRound {
  const r = decode("Round", data);
  const w = r.winner as number;
  return {
    roundId: n(r.roundId),
    state: key(r.state) as LiveRound["state"],
    startTs: n(r.startTs),
    endTs: n(r.endTs),
    winner: w === 255 ? null : w,
    players: r.players,
    finalQ: (r.finalQ as unknown[]).map((x) => n(x as never) / USDC),
    caseKey: r.case.toBase58(),
  };
}

/** `order[slot] = suspect id`: how the VRF shuffled the cards. Identity until the draw is made. */
export function parseDrawOrder(data: Uint8Array): number[] {
  const d = decode("Draw", data);
  return Array.from(d.order as number[]);
}

export function parseConfig(data: Uint8Array): { nextRoundId: number; minDeposit: number; maxDeposit: number } {
  const c = decode("Config", data);
  return { nextRoundId: n(c.nextRoundId), minDeposit: n(c.minDeposit) / USDC, maxDeposit: n(c.maxDeposit) / USDC };
}

export { coder as accountsCoder };

export interface LiveReceipt {
  deposited: number;
  settled: boolean;
}
export function parseReceipt(data: Uint8Array): LiveReceipt {
  const r = decode("Receipt", data);
  return { deposited: n(r.deposited) / USDC, settled: r.settled };
}

export interface LiveCaseFile {
  round: string;
  owner: string;
  asset: string;
  variant: "plain" | "earlyRead" | "closeCall";
  culprit: number;
  firstBuyT: number;
  shares: number;
  entryPrice: number;
  profit: number;
}
export function parseCaseFile(data: Uint8Array): LiveCaseFile {
  const c = decode("CaseFile", data);
  return {
    round: c.round.toBase58(),
    owner: c.owner.toBase58(),
    asset: c.asset.toBase58(),
    variant: key(c.variant) as LiveCaseFile["variant"],
    culprit: c.culprit,
    firstBuyT: c.firstBuyT,
    shares: n(c.shares) / USDC,
    entryPrice: n(c.entryMicro) / USDC,
    profit: n(c.profitMicro) / USDC,
  };
}

/** What the Case account holds that a player needs to check the reveal: its id and the nine sealed hashes. */
export function parseCase(data: Uint8Array): { caseId: Uint8Array; culpritCommit: Uint8Array; clueCommits: Uint8Array[] } {
  const c = decode("Case", data);
  return {
    caseId: Uint8Array.from(c.caseId),
    culpritCommit: Uint8Array.from(c.culpritCommit),
    clueCommits: (c.clueCommits as number[][]).map((h) => Uint8Array.from(h)),
  };
}
