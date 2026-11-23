"use client";

import { Connection, type PublicKey } from "@solana/web3.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FEE_BPS, prices as lmsrPrices, quoteBuy, quoteSell } from "@lineup/shared";
import type { Action, RoundState } from "../mock-round";
import { CASE_SERVICE_URL, BASE_RPC, DELEGATION_PROGRAM, ER_RPC, PROGRAM_ID } from "./config";
import { parseConfig, parseDrawOrder, parseMarket, parsePosition, parseRound, type LiveMarket, type LivePosition, type LiveRound } from "./decode";
import { explainError } from "./errors";
import { IDENTITY_ORDER, appendHistory, liquidity, slotToId, toDisplay, toRoundState, withSlippage, type History } from "./mapping";
import { createSessionKey, forgetSession, loadSession } from "./session";
import { keySigner, sendBase, sendEr, type Signer } from "./send";
import { P, createSessionIx, delegatePositionIx, fundSessionIx, joinIxs, sessionTokenPda, tradeIx } from "./tx";

export type Phase = "loading" | "no-round" | "ready" | "error";
export type PositionPlace = "none" | "base" | "rollup";

export interface PublicCard {
  case_id: string;
  title: string;
  setting: string;
  suspects: { id: number; name: string; role: string; opening_statement: string }[];
}

export interface Live {
  phase: Phase;
  error: string | null;
  round: LiveRound | null;
  market: LiveMarket | null;
  position: LivePosition | null;
  place: PositionPlace;
  order: number[];
  card: PublicCard | null;
  state: RoundState | null;
  /** Player-facing progress of the join steps. */
  step: string | null;
  notice: string | null;
  hasSession: boolean;
  limits: { minDeposit: number; maxDeposit: number };
}

const POLL_MS = 1_200;
const base = new Connection(BASE_RPC, "confirmed");
const er = new Connection(ER_RPC, "confirmed");

/**
 * Follows one round on Solana and the Ephemeral Rollup and turns it into the state the screen already draws.
 * Polling (not websockets) keeps it simple and survives flaky connections; every poll is one batched read.
 */
export function useLiveRound(opts: {
  roundId?: number;
  wallet: PublicKey | null;
  sign: ((tx: import("@solana/web3.js").Transaction) => Promise<import("@solana/web3.js").Transaction>) | null;
}) {
  const { wallet, sign } = opts;
  const [phase, setPhase] = useState<Phase>("loading");
  const [error, setError] = useState<string | null>(null);
  const [roundId, setRoundId] = useState<number | null>(opts.roundId ?? null);
  const [round, setRound] = useState<LiveRound | null>(null);
  const [market, setMarket] = useState<LiveMarket | null>(null);
  const [position, setPosition] = useState<LivePosition | null>(null);
  const [place, setPlace] = useState<PositionPlace>("none");
  const [order, setOrder] = useState<number[]>(IDENTITY_ORDER);
  const [card, setCard] = useState<PublicCard | null>(null);
  const [step, setStep] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [limits, setLimits] = useState({ minDeposit: 1, maxDeposit: 500 });
  const [history, setHistory] = useState<History>([]);
  const [tick, setTick] = useState(0);
  const [skew, setSkew] = useState(0); // seconds to add to the local clock to get chain time
  const skewRef = useRef(0);
  const cardFor = useRef<string | null>(null);

  const roundKey = useMemo(() => (roundId === null ? null : P.round(roundId)[0]), [roundId]);
  const nowSecs = useCallback(() => Math.floor(Date.now() / 1000 + skew), [skew]);

  // Chain time, so the countdown matches what the program checks.
  useEffect(() => {
    base
      .getSlot("confirmed")
      .then((s) => base.getBlockTime(s))
      .then((t) => {
        if (t) {
          skewRef.current = t - Date.now() / 1000;
          setSkew(skewRef.current);
        }
      })
      .catch(() => {});
  }, []);

  // Which round: the one asked for, or the newest.
  useEffect(() => {
    if (roundId !== null) return;
    let off = false;
    base
      .getAccountInfo(P.config()[0])
      .then((i) => {
        if (off) return;
        if (!i) return setPhase("no-round");
        const c = parseConfig(i.data);
        setLimits({ minDeposit: c.minDeposit, maxDeposit: c.maxDeposit });
        if (c.nextRoundId === 0) setPhase("no-round");
        else setRoundId(c.nextRoundId - 1);
      })
      .catch((e) => !off && (setPhase("error"), setError(explainError(e))));
    return () => {
      off = true;
    };
  }, [roundId]);

  // The poll.
  useEffect(() => {
    if (roundKey === null) return;
    let off = false;
    let n = 0;
    const run = async () => {
      if (off || (typeof document !== "undefined" && document.hidden)) return;
      try {
        const posKey = wallet ? P.position(roundKey, wallet)[0] : null;
        const marketKey = P.market(roundKey)[0];
        const erKeys = posKey ? [marketKey, posKey] : [marketKey];
        const [erInfos, roundInfo] = await Promise.all([
          er.getMultipleAccountsInfo(erKeys).catch(() => erKeys.map(() => null)),
          n % 4 === 0 ? base.getAccountInfo(roundKey) : Promise.resolve(undefined),
        ]);
        if (off) return;
        if (roundInfo) setRound(parseRound(roundInfo.data));
        else if (roundInfo === null) {
          setPhase("no-round");
          return;
        }

        // The Market lives on the rollup while delegated, and on Solana before it is delegated and after it returns.
        const erMarket = erInfos[0] && erInfos[0].owner.equals(PROGRAM_ID) ? erInfos[0] : null;
        const chosen = erMarket ?? (await base.getAccountInfo(marketKey));
        if (chosen && chosen.owner.equals(PROGRAM_ID)) {
          const m = parseMarket(chosen.data);
          setMarket(m);
          // History is kept by suspect id and put in display order when drawn, so a late shuffle cannot scramble it.
          const t = Math.floor(Date.now() / 1000 + skewRef.current) - m.startTs;
          setHistory((h) => appendHistory(h, Math.max(0, t), lmsrPrices(m.q, liquidity(m))));
        }

        if (posKey) {
          const erPos = erInfos[1] && erInfos[1].owner.equals(PROGRAM_ID) ? erInfos[1] : null;
          if (erPos) {
            setPosition(parsePosition(erPos.data));
            setPlace("rollup");
          } else {
            const b = await base.getAccountInfo(posKey);
            if (off) return;
            if (b && b.owner.equals(PROGRAM_ID)) {
              setPosition(parsePosition(b.data));
              setPlace("base");
            } else if (b && b.owner.equals(DELEGATION_PROGRAM)) {
              setPlace("rollup"); // delegated but the rollup has not served it yet
            } else {
              setPosition(null);
              setPlace("none");
            }
          }
        } else {
          setPosition(null);
          setPlace("none");
        }

        if (n % 5 === 0) {
          const d = await base.getAccountInfo(P.draw(roundKey)[0]);
          if (d && !off) setOrder(parseDrawOrder(d.data));
        }
        setPhase("ready");
        setError(null);
        setTick((x) => x + 1);
      } catch (e) {
        if (!off) setError(explainError(e));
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

  // Public card for the case this round plays.
  useEffect(() => {
    if (!market || !CASE_SERVICE_URL) return;
    const hex = Buffer.from(market.caseId).toString("hex");
    if (cardFor.current === hex) return;
    cardFor.current = hex;
    fetch(`${CASE_SERVICE_URL}/cases/by-hash/${hex}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((c) => c && setCard(c as PublicCard))
      .catch(() => {});
  }, [market]);

  // Is there a usable session key for this wallet and round? Re-checked on every poll so expiry shows up.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const hasSession = useMemo(() => (wallet && roundKey ? loadSession(wallet.toBase58(), roundKey.toBase58(), nowSecs()) !== null : false), [wallet, roundKey, tick, nowSecs]);

  const state = useMemo(
    () => (market ? toRoundState(market, position, nowSecs(), order, history.map((x) => ({ t: x.t, p: toDisplay(x.p, order) }))) : null),
    // `tick` makes the clock advance with each poll; the screen also re-renders its own countdown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [market, position, order, history, tick],
  );

  const walletSigner = useCallback(
    (): Signer | null => (wallet && sign ? { publicKey: wallet, sign } : null),
    [wallet, sign],
  );

  /** Deposit, then hand the position to the rollup, with a session key so later trades need no popup. */
  const join = useCallback(
    async (depositUsdc: number) => {
      const w = walletSigner();
      if (!w || !wallet || roundKey === null || roundId === null) return;
      setNotice(null);
      try {
        if (place === "none") {
          setStep("Approve the deposit in your wallet…");
          await sendBase(base, await joinIxs({ player: wallet, round: roundKey, roundId, depositUsdc }), w);
        }
        setStep("Moving your position to the fast lane…");
        const ixs = [await delegatePositionIx({ owner: wallet, round: roundKey })];
        const extra = [];
        const end = round?.endTs ?? nowSecs() + 600;
        const session = loadSession(wallet.toBase58(), roundKey.toBase58(), nowSecs()) ?? null;
        if (!session) {
          const kp = createSessionKey(wallet.toBase58(), roundKey.toBase58(), end + 600);
          if (kp) {
            ixs.push(fundSessionIx(wallet, kp.publicKey), await createSessionIx({ sessionKey: kp.publicKey, authority: wallet, validUntil: end + 600 }));
            extra.push(kp);
          }
        }
        await sendBase(base, ixs, w, extra);
        setStep(null);
        setNotice("You are in. Pick a suspect and trade.");
      } catch (e) {
        setStep(null);
        // A half-made session key is useless; drop it so the next try makes a clean one.
        if (wallet && roundKey) forgetSession(wallet.toBase58(), roundKey.toBase58());
        setNotice(explainError(e));
      }
    },
    [walletSigner, wallet, roundKey, roundId, place, round, nowSecs],
  );

  /** `dispatch` for the trade ticket. Slots are display positions; the transaction needs the suspect id. */
  const dispatch = useCallback(
    (a: Action) => {
      if (a.type === "dismiss") return setNotice(null);
      if (a.type !== "trade" || !state || !wallet || roundKey === null || !market) return;
      void (async () => {
        const q = state.q;
        const b = liquidity(market);
        const quote = a.side === "buy" ? quoteBuy(q, b, a.suspect, a.shares, FEE_BPS) : quoteSell(q, b, a.suspect, a.shares, FEE_BPS);
        const bound = withSlippage(quote.total, a.side);
        const session = loadSession(wallet.toBase58(), roundKey.toBase58(), nowSecs());
        const make = async (signer: PublicKey, token: PublicKey | null) =>
          tradeIx({ side: a.side, signer, owner: wallet, round: roundKey, suspectId: slotToId(a.suspect, order), shares: a.shares, bound, sessionToken: token });
        try {
          setNotice(null);
          if (session) {
            try {
              await sendEr(er, [await make(session.keypair.publicKey, sessionTokenPda(session.keypair.publicKey, wallet))], keySigner(session.keypair));
              return;
            } catch (e) {
              // The session path is the fast one, but if the rollup will not take it, the wallet can still sign.
              if (!sign) throw e;
              setNotice("Session key was not accepted. Approve this trade in your wallet.");
            }
          }
          const w = walletSigner();
          if (!w) throw new Error("Connect your wallet to trade.");
          await sendEr(er, [await make(wallet, null)], w);
          setNotice(null);
        } catch (e) {
          setNotice(explainError(e));
        }
      })();
    },
    [state, wallet, roundKey, market, order, nowSecs, sign, walletSigner],
  );

  return {
    phase,
    error,
    round,
    market,
    position,
    place,
    order,
    card,
    state,
    step,
    notice,
    hasSession,
    limits,
    join,
    dispatch,
    nowSecs,
  };
}
