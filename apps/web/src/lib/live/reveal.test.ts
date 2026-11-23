import { BN, BorshAccountsCoder, type Idl } from "@anchor-lang/core";
import { Keypair } from "@solana/web3.js";
import { sealCase, caseIdFromString } from "@lineup/shared/commit";
import { describe, expect, it } from "vitest";
import { parseCaseFile, parseReceipt, type LivePosition } from "./decode";
import idl from "./lineup.idl.json";
import { computeResult, previewVariant } from "./result";
import { P, claimIx, mintCaseFileIx } from "./tx";
import { verifyBundle } from "./verify-bundle";

const coder = new BorshAccountsCoder(idl as unknown as Idl);
const bn = (x: number) => new BN(String(x));
const U = 1_000_000;
const pk = () => Keypair.generate().publicKey;
const pos = (over: Partial<LivePosition> = {}): LivePosition => ({
  owner: "x", cash: 81.4, shares: [0, 0, 60, 0], cost: [0, 0, 18.6, 0], firstBuyT: [null, null, 42, null], trades: 3, ...over,
});

describe("what a player is owed, mirroring the program", () => {
  it("pays leftover cash plus a dollar per culprit share, and profit is payout minus deposit", () => {
    const r = computeResult(pos(), { deposited: 100, settled: false }, 2);
    expect(r.payout).toBeCloseTo(141.4, 6);
    expect(r.profit).toBeCloseTo(41.4, 6);
    expect(r.culpritShares).toBe(60);
    expect(r.avgEntry).toBeCloseTo(0.31, 6);
    expect(r).toMatchObject({ eligible: true, variant: "Early read", firstBuyT: 42 });
  });
  it("a player who backed the wrong suspect gets only their cash, shows a loss and cannot mint", () => {
    const r = computeResult(pos({ cash: 40, shares: [50, 0, 0, 0], cost: [60, 0, 0, 0], firstBuyT: [10, null, null, null] }), { deposited: 100, settled: false }, 2);
    expect(r).toMatchObject({ payout: 40, profit: -60, eligible: false, variant: null, avgEntry: null });
    expect(r.totalCostHeld).toBe(60);
  });
  it("uses the same rarity rules as the program, at the same edges", () => {
    // These are the cases in programs/lineup/src/state/case_file.rs.
    expect(previewVariant(0, 0.349999)).toBe("Early read");
    expect(previewVariant(59, 0.1)).toBe("Early read");
    expect(previewVariant(60, 0.1)).toBe("Plain file");
    expect(previewVariant(30, 0.35)).toBe("Plain file");
    expect(previewVariant(180, 0.9)).toBe("Close call");
    expect(previewVariant(179, 0.9)).toBe("Plain file");
    expect(previewVariant(10, 0.1, 60)).toBe("Early read");
  });
});

describe("reading the new accounts", () => {
  it("decodes a Receipt and a CaseFile marker", async () => {
    const rec = parseReceipt(Buffer.from(await coder.encode("Receipt", { round: pk(), owner: pk(), deposited: bn(100 * U), settled: false, bump: 1 })));
    expect(rec).toEqual({ deposited: 100, settled: false });
    const [round, owner, asset] = [pk(), pk(), pk()];
    const cf = parseCaseFile(
      Buffer.from(await coder.encode("CaseFile", { round, owner, asset, variant: { EarlyRead: {} }, culprit: 2, first_buy_t: 42, shares: bn(60 * U), entry_micro: bn(310_000), profit_micro: bn(41_400_000), bump: 1 })),
    );
    expect(cf).toMatchObject({ owner: owner.toBase58(), asset: asset.toBase58(), variant: "earlyRead", culprit: 2, firstBuyT: 42, shares: 60, entryPrice: 0.31, profit: 41.4 });
  });
});

describe("mint and claim transactions", () => {
  it("mint_case_file names the position, receipt, marker, collection and the Core program", async () => {
    const [player, round, asset, collection] = [pk(), pk(), pk(), pk()];
    const ix = await mintCaseFileIx({ player, round, asset, collection });
    expect(ix.data.subarray(0, 8)).toEqual(Buffer.from(idl.instructions.find((i) => i.name === "mint_case_file")!.discriminator));
    const keys = ix.keys.map((k) => k.pubkey.toBase58());
    for (const want of [P.position(round, player)[0], P.receipt(round, player)[0], P.caseFile(round, player)[0], P.collection()[0], P.collectionAuthority()[0], asset, collection]) {
      expect(keys).toContain(want.toBase58());
    }
    expect(keys).toContain("CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d");
    expect(ix.keys.filter((k) => k.isSigner).map((k) => k.pubkey.toBase58()).sort()).toEqual([asset.toBase58(), player.toBase58()].sort());
  });
  it("the claim carries no extra signer, so mint then claim is one transaction with two signers", async () => {
    const ix = await claimIx({ player: pk(), round: pk() });
    expect(ix.keys.filter((k) => k.isSigner)).toHaveLength(1);
  });
});

describe("checking the answer in the browser against the seal", () => {
  const sealed = () => {
    const clues = Array.from({ length: 8 }, (_, i) => ({ index: i, text: `Clue number ${i} with a fact in it.` }));
    const s = sealCase({ case_id: "lineup-010", culprit: 2, clues });
    const id16 = caseIdFromString("lineup-010");
    const onchain = { caseId: Uint8Array.from(id16), culpritCommit: Uint8Array.from(s.publicPart.culpritCommit), clueCommits: s.publicPart.clueCommits.map((h) => Uint8Array.from(h)) };
    const bundle = {
      case_id: "lineup-010",
      culprit: 2,
      culprit_salt: s.secrets.culpritSalt.toString("hex"),
      clues: clues.map((c, i) => ({ index: i, text: c.text, salt: s.secrets.clueSalts[i]!.toString("hex") })),
      solution: { explanation: "because", clue_notes: [], attributes: [] },
    };
    return { onchain, bundle };
  };
  it("accepts a bundle made by the server's sealing code, so the two implementations agree", async () => {
    const { onchain, bundle } = sealed();
    expect(await verifyBundle(bundle, onchain)).toEqual([]);
  });
  it("finds a changed clue, a wrong culprit and a malformed salt", async () => {
    const { onchain, bundle } = sealed();
    const t1 = structuredClone(bundle);
    t1.clues[4]!.text += "!";
    expect(await verifyBundle(t1, onchain)).toEqual(["Clue 5 does not match what was sealed."]);
    const t2 = structuredClone(bundle);
    t2.culprit = 1;
    expect(await verifyBundle(t2, onchain)).toEqual(["The culprit does not match what was sealed before the round."]);
    const t3 = structuredClone(bundle);
    t3.clues[0]!.salt = "zz";
    expect(await verifyBundle(t3, onchain)).toEqual(["Clue 1 proof is malformed."]);
  });
  it("normalises text the way the sealer does (NFC)", async () => {
    const clues = Array.from({ length: 8 }, (_, i) => ({ index: i, text: i === 0 ? "Café was open at nine." : `Clue ${i} states a fact.` }));
    const s = sealCase({ case_id: "lineup-011", culprit: 0, clues });
    const onchain = { caseId: Uint8Array.from(caseIdFromString("lineup-011")), culpritCommit: Uint8Array.from(s.publicPart.culpritCommit), clueCommits: s.publicPart.clueCommits.map((h) => Uint8Array.from(h)) };
    const bundle = { case_id: "lineup-011", culprit: 0, culprit_salt: s.secrets.culpritSalt.toString("hex"), clues: clues.map((c, i) => ({ index: i, text: c.text, salt: s.secrets.clueSalts[i]!.toString("hex") })), solution: { explanation: "", clue_notes: [], attributes: [] } };
    expect(await verifyBundle(bundle, onchain)).toEqual([]);
  });
});
