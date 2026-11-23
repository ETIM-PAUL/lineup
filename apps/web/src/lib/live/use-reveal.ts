"use client";

import { Connection, Keypair, PublicKey, type Transaction } from "@solana/web3.js";
import { useCallback, useEffect, useMemo, useState } from "react";
import { BASE_RPC, CASE_SERVICE_URL, DELEGATION_PROGRAM, ER_RPC, PROGRAM_ID } from "./config";
import {
  parseCase,
  parseCaseFile,
  parseConfig,
  parseDrawOrder,
  parseMarket,
  parsePosition,
  parseReceipt,
  parseRound,
  type LiveCaseFile,
  type LivePosition,
  type LiveReceipt,
  type LiveRound,
} from "./decode";
import { explainError } from "./errors";
import { IDENTITY_ORDER } from "./mapping";
import { computeResult, type Result } from "./result";
import { sendBase, sendEr, type Signer } from "./send";
import { P, claimIx, mintCaseFileIx, undelegatePositionIx } from "./tx";
import { verifyBundle, type Bundle } from "./verify-bundle";
import type { PublicCard } from "./use-live-round";

const base = new Connection(BASE_RPC, "confirmed");
const er = new Connection(ER_RPC, "confirmed");
const POLL_MS = 2_000;

export type Place = "none" | "base" | "rollup";

/** Everything the reveal screen needs, from Solana and the case service. */
export function useReveal(opts: { wallet: PublicKey | null; sign: ((tx: Transaction) => Promise<Transaction>) | null }) {
  const { wallet, sign } = opts;
  const [roundId, setRoundId] = useState<number | null>(null);
  const [round, setRound] = useState<LiveRound | null>(null);
  const [phase, setPhase] = useState<"loading" | "no-round" | "ready">("loading");
  const [order, setOrder] = useState<number[]>(IDENTITY_ORDER);
  const [position, setPosition] = useState<LivePosition | null>(null);
  const [place, setPlace] = useState<Place>("none");
  const [receipt, setReceipt] = useState<LiveReceipt | null>(null);
  const [caseFile, setCaseFile] = useState<LiveCaseFile | null>(null);
  const [collection, setCollection] = useState<PublicKey | null>(null);
  const [onchainCase, setOnchainCase] = useState<ReturnType<typeof parseCase> | null>(null);
  const [card, setCard] = useState<PublicCard | null>(null);
  const [bundle, setBundle] = useState<Bundle | null>(null);
  const [bundleProblems, setBundleProblems] = useState<string[] | null>(null);
  const [step, setStep] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [marketCaseHex, setMarketCaseHex] = useState<string | null>(null);

  // Newest round.
  useEffect(() => {
    let off = false;
    base.getAccountInfo(P.config()[0]).then((i) => {
      if (off) return;
      const c = i ? parseConfig(i.data) : null;
      if (!c || c.nextRoundId === 0) setPhase("no-round");
      else setRoundId(c.nextRoundId - 1);
    }).catch(() => !off && setPhase("no-round"));
    return () => {
      off = true;
    };
  }, []);

  const roundKey = useMemo(() => (roundId === null ? null : P.round(roundId)[0]), [roundId]);

  useEffect(() => {
    if (roundKey === null) return;
    let off = false;
    let n = 0;
    const run = async () => {
      if (off || (typeof document !== "undefined" && document.hidden)) return;
      try {
        const r = await base.getAccountInfo(roundKey);
        if (!r || off) return;
        const round = parseRound(r.data);
        setRound(round);
        if (n % 5 === 0) {
          const [d, c, cfg] = await Promise.all([
            base.getAccountInfo(P.draw(roundKey)[0]),
            base.getAccountInfo(new PublicKey(round.caseKey)).catch(() => null),
            base.getAccountInfo(P.collection()[0]),
          ]);
          if (off) return;
          if (d) setOrder(parseDrawOrder(d.data));
          if (c && c.owner.equals(PROGRAM_ID)) setOnchainCase(parseCase(c.data));
          // CollectionInfo: 8 byte discriminator, then the collection address.
          if (cfg && cfg.owner.equals(PROGRAM_ID)) setCollection(new PublicKey(cfg.data.subarray(8, 40)));
        }
        if (wallet) {
          const keys = [P.position(roundKey, wallet)[0], P.receipt(roundKey, wallet)[0], P.caseFile(roundKey, wallet)[0]];
          const [pos, rec, cf] = await base.getMultipleAccountsInfo(keys);
          if (off) return;
          if (pos?.owner.equals(PROGRAM_ID)) {
            setPosition(parsePosition(pos.data));
            setPlace("base");
          } else if (pos?.owner.equals(DELEGATION_PROGRAM)) {
            setPlace("rollup");
          } else {
            setPosition(null);
            setPlace("none");
          }
          setReceipt(rec?.owner.equals(PROGRAM_ID) ? parseReceipt(rec.data) : null);
          setCaseFile(cf?.owner.equals(PROGRAM_ID) ? parseCaseFile(cf.data) : null);
        }
        setPhase("ready");
      } catch {
        /* keep the last good state; the next poll retries */
      } finally {
        n++;
      }
    };
    void run();
    const id = setInterval(run, POLL_MS);
    return () => {
      off = true;
      clearInterval(id);
    };
  }, [roundKey, wallet]);

  // Which case is this? The Market (still on Solana after close) names it by hash.
  useEffect(() => {
    if (!roundKey) return;
    base.getAccountInfo(P.market(roundKey)[0]).then((i) => {
      if (i?.owner.equals(PROGRAM_ID)) setMarketCaseHex(Buffer.from(parseMarket(i.data).caseId).toString("hex"));
    }).catch(() => {});
  }, [roundKey, round?.state]);

  useEffect(() => {
    if (!CASE_SERVICE_URL || !marketCaseHex) return;
    fetch(`${CASE_SERVICE_URL}/cases/by-hash/${marketCaseHex}`).then((r) => (r.ok ? r.json() : null)).then((c) => c && setCard(c as PublicCard)).catch(() => {});
  }, [marketCaseHex]);

  // The answer and the proof, once the round is revealed. Shown only if every hash matches what was sealed.
  const revealed = round?.state === "revealed" || round?.state === "settled";
  useEffect(() => {
    if (!revealed || !card || !onchainCase || !CASE_SERVICE_URL || bundle) return;
    let off = false;
    fetch(`${CASE_SERVICE_URL}/cases/${card.case_id}/reveal`)
      .then((r) => (r.ok ? (r.json() as Promise<Bundle>) : null))
      .then(async (b) => {
        if (!b || off) return;
        const problems = await verifyBundle(b, onchainCase);
        if (off) return;
        setBundleProblems(problems);
        if (problems.length === 0) setBundle(b);
      })
      .catch(() => {});
    return () => {
      off = true;
    };
  }, [revealed, card, onchainCase, bundle]);

  const result: Result | null = useMemo(
    () => (position && receipt && round?.winner != null ? computeResult(position, receipt, round.winner, round.endTs - round.startTs) : null),
    [position, receipt, round],
  );

  const walletSigner = useCallback((): Signer | null => (wallet && sign ? { publicKey: wallet, sign } : null), [wallet, sign]);

  /** Claim the payout and, for a winner, mint the case file in the same transaction (mint first: claim closes the Position). */
  const claim = useCallback(async () => {
    const w = walletSigner();
    if (!w || !wallet || roundKey === null) return;
    setNotice(null);
    try {
      setStep("Approve in your wallet…");
      const ixs = [];
      const extra: Keypair[] = [];
      if (result?.eligible && !caseFile && collection) {
        const asset = Keypair.generate();
        ixs.push(await mintCaseFileIx({ player: wallet, round: roundKey, asset: asset.publicKey, collection }));
        extra.push(asset);
      }
      ixs.push(await claimIx({ player: wallet, round: roundKey }));
      await sendBase(base, ixs, w, extra);
      setNotice(extra.length ? "Claimed, and your case file is in your collection." : "Claimed.");
    } catch (e) {
      setNotice(explainError(e));
    } finally {
      setStep(null);
    }
  }, [walletSigner, wallet, roundKey, result, caseFile, collection]);

  /** After the end anyone may bring a position back from the rollup, so the player can claim. */
  const bringHome = useCallback(async () => {
    const w = walletSigner();
    if (!w || !wallet || roundKey === null) return;
    setNotice(null);
    try {
      setStep("Bringing your position back to Solana…");
      await sendEr(er, [await undelegatePositionIx({ payer: wallet, round: roundKey, owner: wallet })], w);
    } catch (e) {
      setNotice(explainError(e));
    } finally {
      setStep(null);
    }
  }, [walletSigner, wallet, roundKey]);

  return { phase, round, order, position, place, receipt, caseFile, collection, card, bundle, bundleProblems, result, step, notice, claim, bringHome };
}
