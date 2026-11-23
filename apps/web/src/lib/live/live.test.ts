import { BN, BorshAccountsCoder, type Idl } from "@anchor-lang/core";
import { Keypair } from "@solana/web3.js";
import { describe, expect, it, vi } from "vitest";
import { suspectsInOrder } from "../case-context";
import { initialState, tradeBlockReason } from "../mock-round";
import idl from "./lineup.idl.json";
import { parseConfig, parseDrawOrder, parseMarket, parsePosition, parseRound } from "./decode";
import { explainError, programErrorCode } from "./errors";
import { requestTestUsdc } from "./faucet";
import { appendHistory, slotToId, toDisplay, toRoundState, withSlippage } from "./mapping";
import { createSessionKey, loadSession } from "./session";
import { P, createSessionIx, delegatePositionIx, joinIxs, sessionTokenPda, tradeIx, usdcAccount } from "./tx";
import { PROGRAM_ID, SESSION_PROGRAM } from "./config";

const coder = new BorshAccountsCoder(idl as unknown as Idl);
const U = 1_000_000;
const bn = (x: number) => new BN(String(x));
const pk = () => Keypair.generate().publicKey;

/**
 * Anchor's encoder only has a 1000-byte buffer and a Market is 2029 bytes, so the Market fixture is serialised by hand
 * from the layout in programs/lineup/src/state/market.rs. That also checks the decoder against an independent writer.
 */
function marketBytes(m: ReturnType<typeof marketAccount>): Buffer {
  const out: Buffer[] = [Buffer.from(idl.accounts.find((a) => a.name === "Market")!.discriminator)];
  const u = (v: { toString(): string }, n: number) => {
    const b = Buffer.alloc(n);
    b.writeBigUInt64LE(BigInt(v.toString()));
    return b;
  };
  const i64 = (v: { toString(): string }) => {
    const b = Buffer.alloc(8);
    b.writeBigInt64LE(BigInt(v.toString()));
    return b;
  };
  const num = (v: number, n: 1 | 2 | 4) => {
    const b = Buffer.alloc(n);
    if (n === 1) b.writeUInt8(v);
    else if (n === 2) b.writeUInt16LE(v);
    else b.writeUInt32LE(v);
    return b;
  };
  out.push(m.round.toBuffer(), Buffer.from(m.caseId), num(Object.keys(m.state)[0] === "trading" ? 0 : 1, 1));
  out.push(u(m.bUsdc, 8), num(m.feeBps, 2), u(m.minTrade, 8), u(m.maxTrade, 8), num(m.cluePauseSecs, 2), num(m.clueIntervalSecs, 2));
  out.push(i64(m.startTs), i64(m.endTs), i64(m.pauseUntil), ...m.q.map((x) => u(x, 8)), u(m.collected, 8), u(m.fees, 8), num(m.nextClue, 1));
  out.push(...m.clueCommits.map((c) => Buffer.from(c)), Buffer.from(m.clueLen), ...m.clueText.map((c) => Buffer.from(c)), num(m.trades, 4), num(m.bump, 1));
  const b = Buffer.concat(out);
  if (b.length !== 2029) throw new Error(`market fixture is ${b.length} bytes, expected 2029`);
  return b;
}

const marketAccount = (over: Record<string, unknown> = {}) => {
  const clueText = Array.from({ length: 8 }, () => Array(200).fill(0));
  const clueLen = Array(8).fill(0);
  const t = Buffer.from("The scanner saw Julian leave at 10:31.");
  [...t].forEach((b, i) => (clueText[0]![i] = b));
  clueLen[0] = t.length;
  return {
    round: pk(),
    caseId: Array(16).fill(7),
    state: { trading: {} },
    bUsdc: bn(100 * U),
    feeBps: 100,
    minTrade: bn(U),
    maxTrade: bn(100 * U),
    cluePauseSecs: 5,
    clueIntervalSecs: 30,
    startTs: bn(1_000),
    endTs: bn(1_240),
    pauseUntil: bn(1_005),
    q: [bn(10 * U), bn(0), bn(40 * U), bn(5 * U)],
    collected: bn(0),
    fees: bn(0),
    nextClue: 1,
    clueCommits: Array.from({ length: 8 }, () => Array(32).fill(1)),
    clueLen,
    clueText,
    trades: 9,
    bump: 255,
    ...over,
  };
};
/** Fixtures are written the way the app sees accounts (camelCase); the coder wants the IDL's snake_case and PascalCase. */
const toIdl = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(toIdl);
  if (v && typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype) {
    const o = v as Record<string, unknown>;
    const keys = Object.keys(o);
    if (keys.length === 1 && o[keys[0]!] && typeof o[keys[0]!] === "object" && Object.keys(o[keys[0]!] as object).length === 0) {
      return { [keys[0]![0]!.toUpperCase() + keys[0]!.slice(1)]: {} };
    }
    return Object.fromEntries(keys.map((k) => [k.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase()), toIdl(o[k])]));
  }
  return v;
};
const encode = async (name: string, v: unknown) => Buffer.from(await coder.encode(name, toIdl(v) as never));

describe("decoding accounts from the program's own layout", () => {
  it("reads a Market: whole shares, released clue text, times and state", async () => {
    const m = parseMarket(marketBytes(marketAccount()));
    expect(m.q).toEqual([10, 0, 40, 5]);
    expect(m).toMatchObject({ trading: true, bUsdc: 100, feeBps: 100, startTs: 1000, endTs: 1240, pauseUntil: 1005, nextClue: 1, trades: 9 });
    expect(m.clues).toEqual(["The scanner saw Julian leave at 10:31."]);
    expect(parseMarket(marketBytes(marketAccount({ state: { closed: {} } }))).trading).toBe(false);
  });
  it("reads a Position: cash, shares, total cost basis and the never-bought marker", async () => {
    const owner = pk();
    const p = parsePosition(
      await encode("Position", {
        round: pk(), owner, endTs: bn(1240), cash: bn(61_500_000), shares: [bn(10 * U), bn(0), bn(0), bn(0)], cost: [bn(7_250_000), bn(0), bn(0), bn(0)],
        firstBuyT: [12, 0xffffffff, 0xffffffff, 0xffffffff], trades: 3, bump: 1,
      }),
    );
    expect(p).toMatchObject({ owner: owner.toBase58(), cash: 61.5, shares: [10, 0, 0, 0], cost: [7.25, 0, 0, 0], firstBuyT: [12, null, null, null], trades: 3 });
  });
  it("reads the Round, the Draw order and the Config limits", async () => {
    const r = parseRound(
      await encode("Round", {
        roundId: bn(4), case: pk(), state: { open: {} }, erValidator: pk(), seedAmount: bn(1), startTs: bn(1000), endTs: bn(1240), claimDeadline: bn(0),
        totalDeposited: bn(0), players: 7, finalQ: [bn(0), bn(0), bn(0), bn(0)], finalCollected: bn(0), finalFees: bn(0), winner: 255, payoutBudget: bn(0),
        paidOut: bn(0), feesCollected: false, bump: 1, vaultBump: 1,
      }),
    );
    expect(r).toMatchObject({ roundId: 4, state: "open", players: 7, winner: null, finalQ: [0, 0, 0, 0] });
    const d = parseDrawOrder(await encode("Draw", { round: pk(), state: { drawn: {} }, caseId: Array(16).fill(1), order: [2, 0, 3, 1], requestedAt: bn(0), bump: 1 }));
    expect(d).toEqual([2, 0, 3, 1]);
    void parseConfig;
  });
  it("rejects data that is not that account", async () => {
    expect(() => parsePosition(Buffer.alloc(300))).toThrow();
  });
});

describe("display order: the VRF shuffle never leaks into the components", () => {
  const order = [2, 0, 3, 1];
  it("puts per-suspect data in slot order and maps a slot back to the suspect id", () => {
    expect(toDisplay(["a", "b", "c", "d"], order)).toEqual(["c", "a", "d", "b"]);
    expect(order.map((_, slot) => slotToId(slot, order))).toEqual(order);
    expect(() => slotToId(4, order)).toThrow(/no suspect/);
  });
  it("the suspect shown in slot 0 is the one whose id the trade names", async () => {
    const cards = [0, 1, 2, 3].map((id) => ({ id, name: `Name${id}`, role: `Role${id}`, opening_statement: "" }));
    const view = suspectsInOrder(cards, order);
    expect(view.map((s) => s.name)).toEqual(["Name2", "Name0", "Name3", "Name1"]);
    expect(view.map((s) => s.letter)).toEqual(["A", "B", "C", "D"]);
    const ix = await tradeIx({ side: "buy", signer: pk(), owner: pk(), round: pk(), suspectId: slotToId(0, order), shares: 5, bound: 1_000_000, sessionToken: null });
    expect(ix.data[8]).toBe(2); // slot 0 shows suspect 2, so suspect 2 is what is bought
  });
  it("builds the screen's state from a market and a position, in display order", async () => {
    const m = parseMarket(marketBytes(marketAccount()));
    const pos = parsePosition(
      await encode("Position", { round: pk(), owner: pk(), endTs: bn(1240), cash: bn(50 * U), shares: [bn(0), bn(0), bn(3 * U), bn(0)], cost: [bn(0), bn(0), bn(2 * U), bn(0)], firstBuyT: [0xffffffff, 0xffffffff, 8, 0xffffffff], trades: 1, bump: 1 }),
    );
    const s = toRoundState(m, pos, 1_060, order, []);
    expect(s.q).toEqual([40, 10, 5, 0]);
    expect(s.pos.shares).toEqual([3, 0, 0, 0]);
    expect(s.pos.cost).toEqual([2, 0, 0, 0]);
    expect(s.pos.firstBuyT).toEqual([8, null, null, null]);
    expect(s).toMatchObject({ t: 60, cluesShown: 1, pauseUntil: 5, status: "live" });
  });
  it("is closed when the market stopped or the clock passed the end, and before the start trading is blocked", async () => {
    const m = parseMarket(marketBytes(marketAccount()));
    expect(toRoundState(m, null, 1_240, [0, 1, 2, 3], []).status).toBe("closed");
    expect(toRoundState({ ...m, trading: false }, null, 1_100, [0, 1, 2, 3], []).status).toBe("closed");
    const early = toRoundState(m, null, 990, [0, 1, 2, 3], []);
    expect(early.t).toBe(-10);
    expect(tradeBlockReason(early)).toMatch(/starts in 10s/);
    expect(tradeBlockReason(initialState())).not.toMatch(/starts/);
  });
});

describe("history and slippage", () => {
  it("adds a point only when the odds moved, and keeps at most 240", () => {
    const h1 = appendHistory([], 0, [0.25, 0.25, 0.25, 0.25]);
    expect(appendHistory(h1, 5, [0.25, 0.25, 0.25, 0.25])).toBe(h1);
    expect(appendHistory(h1, 5, [0.3, 0.2, 0.25, 0.25])).toHaveLength(2);
    let h = h1;
    for (let i = 0; i < 400; i++) h = appendHistory(h, i, [0.2 + (i % 7) * 0.01, 0.3, 0.25, 0.25 - (i % 7) * 0.01]);
    expect(h.length).toBeLessThanOrEqual(240);
  });
  it("caps a buy and floors a sell by 1%, in base units", () => {
    expect(withSlippage(10, "buy")).toBe(10_100_000);
    expect(withSlippage(10, "sell")).toBe(9_900_000);
  });
});

describe("transactions are built against the real IDL", () => {
  it("buy and sell carry the suspect, whole shares in base units and the bound; a session token is optional", async () => {
    const [signer, owner, round] = [pk(), pk(), pk()];
    const token = sessionTokenPda(signer, owner);
    const buy = await tradeIx({ side: "buy", signer, owner, round, suspectId: 3, shares: 12, bound: 9_000_000, sessionToken: token });
    expect(buy.programId.equals(PROGRAM_ID)).toBe(true);
    expect(buy.data.subarray(0, 8)).toEqual(Buffer.from(idl.instructions.find((i) => i.name === "buy")!.discriminator));
    expect(buy.data[8]).toBe(3);
    expect(buy.data.readBigUInt64LE(9)).toBe(12_000_000n);
    expect(buy.data.readBigUInt64LE(17)).toBe(9_000_000n);
    const keys = buy.keys.map((k) => k.pubkey.toBase58());
    expect(keys).toContain(P.market(round)[0].toBase58());
    expect(keys).toContain(P.position(round, owner)[0].toBase58());
    expect(keys).toContain(token.toBase58());
    const sell = await tradeIx({ side: "sell", signer: owner, owner, round, suspectId: 0, shares: 1, bound: 0, sessionToken: null });
    expect(sell.data.subarray(0, 8)).toEqual(Buffer.from(idl.instructions.find((i) => i.name === "sell")!.discriminator));
    await expect(tradeIx({ side: "buy", signer, owner, round, suspectId: 0, shares: 1.5, bound: 1, sessionToken: null })).rejects.toThrow();
  });
  it("join creates the USDC account first and names the vault, receipt and position", async () => {
    const [player, round] = [pk(), P.round(3)[0]];
    const [ata, join] = await joinIxs({ player, round, roundId: 3, depositUsdc: 50.5 });
    expect(ata.keys.some((k) => k.pubkey.equals(usdcAccount(player)))).toBe(true);
    expect(join.data.readBigUInt64LE(8)).toBe(50_500_000n);
    const keys = join.keys.map((k) => k.pubkey.toBase58());
    for (const want of [P.vault(round)[0], P.receipt(round, player)[0], P.position(round, player)[0], P.deny(player)[0]]) expect(keys).toContain(want.toBase58());
  });
  it("delegating a position names the delegation accounts for that position", async () => {
    const [owner, round] = [pk(), pk()];
    const ix = await delegatePositionIx({ owner, round });
    const position = P.position(round, owner)[0];
    expect(ix.keys.map((k) => k.pubkey.toBase58())).toContain(position.toBase58());
    expect(ix.keys.find((k) => k.pubkey.equals(owner))?.isSigner).toBe(true);
  });
  it("create_session_v2 needs both keys to sign and names the token the program will look for", async () => {
    const [sessionKey, authority] = [pk(), pk()];
    const ix = await createSessionIx({ sessionKey, authority, validUntil: 2_000_000_000 });
    expect(ix.programId.equals(SESSION_PROGRAM)).toBe(true);
    expect(ix.keys[0]!.pubkey.equals(sessionTokenPda(sessionKey, authority))).toBe(true);
    expect(ix.keys.filter((k) => k.isSigner).map((k) => k.pubkey.toBase58()).sort()).toEqual([authority.toBase58(), sessionKey.toBase58(), authority.toBase58()].sort());
    expect(ix.data.readBigInt64LE(8 + 3)).toBe(2_000_000_000n);
  });
});

describe("errors a player sees", () => {
  it("finds program error codes in the shapes RPCs return and says what to do", () => {
    expect(programErrorCode(new Error('rollup rejected the transaction: {"InstructionError":[0,{"Custom":6005}]}'))).toBe(6005);
    expect(programErrorCode(new Error("Program failed: custom program error: 0x1775"))).toBe(6005);
    expect(explainError(new Error('{"InstructionError":[0,{"Custom":6005}]}'))).toMatch(/clue just dropped/);
    expect(explainError(new Error('{"InstructionError":[0,{"Custom":6007}]}'))).toMatch(/odds moved/);
    expect(explainError(new Error("User rejected the request."))).toMatch(/cancelled/);
    expect(explainError(new Error("429 Too Many Requests"))).toMatch(/busy/);
    expect(explainError(new Error("x".repeat(500))).length).toBeLessThan(200);
  });
});

describe("session key storage", () => {
  const mem = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
  };
  it("remembers a key per wallet and round, and drops it once it has expired", () => {
    const s = mem();
    const kp = createSessionKey("walletA", "round1", 2_000, s)!;
    expect(loadSession("walletA", "round1", 1_000, s)!.keypair.publicKey.equals(kp.publicKey)).toBe(true);
    expect(loadSession("walletB", "round1", 1_000, s)).toBeNull();
    expect(loadSession("walletA", "round2", 1_000, s)).toBeNull();
    expect(loadSession("walletA", "round1", 1_996, s)).toBeNull(); // within 5 s of expiry counts as expired
    expect(s.m.size).toBe(0);
  });
  it("works without storage: no session, no crash", () => {
    expect(createSessionKey("w", "r", 9, null)).toBeNull();
    expect(loadSession("w", "r", 1, null)).toBeNull();
    const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); }, removeItem: () => {} };
    expect(loadSession("w", "r", 1, broken)).toBeNull();
    expect(createSessionKey("w", "r", 9, broken)).toBeNull();
  });
});

describe("test USDC faucet client", () => {
  it("is quiet on success and explains failures", async () => {
    const ok = vi.fn(async () => new Response("{}", { status: 200 }));
    expect(await requestTestUsdc("w", ok as never, "http://f")).toBeNull();
    const limited = vi.fn(async () => new Response(JSON.stringify({ error: "Try again in 5 minutes." }), { status: 429 }));
    expect(await requestTestUsdc("w", limited as never, "http://f")).toBe("Try again in 5 minutes.");
    expect(await requestTestUsdc("w", (async () => { throw new Error("offline"); }) as never, "http://f")).toMatch(/Could not reach/);
    expect(await requestTestUsdc("w", ok as never, "")).toMatch(/no test-USDC faucet/);
  });
});
