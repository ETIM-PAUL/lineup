import { AnchorProvider, BN, Program, type Idl } from "@anchor-lang/core";
import {
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { Connection, Keypair, PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { pdas } from "@lineup/shared/accounts";
import idl from "./lineup.idl.json";
import { DELEGATION_PROGRAM, MAGIC_PROGRAM, MPL_CORE_PROGRAM, PROGRAM_ID, SESSION_PROGRAM, USDC_MINT } from "./config";

export const P = pdas(PROGRAM_ID);
const MAGIC_CONTEXT = new PublicKey("MagicContext1111111111111111111111111111111");

type Acc = Record<string, PublicKey | null>;
interface Builder {
  accountsPartial(a: Acc): Builder;
  instruction(): Promise<TransactionInstruction>;
}

// Instruction building needs no wallet and sends nothing, so a throwaway provider is enough.
const fake = new Keypair();
const provider = new AnchorProvider(
  new Connection("http://127.0.0.1:1"),
  { publicKey: fake.publicKey, signTransaction: async (t: never) => t, signAllTransactions: async (t: never) => t } as never,
  {},
);
const program = new Program(idl as unknown as Idl, provider);

const build = (name: string, args: unknown[], accounts: Acc): Promise<TransactionInstruction> => {
  const m = (program.methods as unknown as Record<string, ((...a: unknown[]) => Builder) | undefined>)[name];
  if (!m) throw new Error(`IDL has no instruction ${name}`);
  return m(...args).accountsPartial(accounts).instruction();
};

const u64 = (x: number) => {
  if (!Number.isSafeInteger(x) || x < 0) throw new Error("amount must be a non-negative integer");
  return BigInt(x);
};

export const sessionTokenPda = (signer: PublicKey, authority: PublicKey) =>
  PublicKey.findProgramAddressSync(
    [Buffer.from("session_token_v2"), PROGRAM_ID.toBuffer(), signer.toBuffer(), authority.toBuffer()],
    SESSION_PROGRAM,
  )[0];

export const usdcAccount = (owner: PublicKey) => getAssociatedTokenAddressSync(USDC_MINT, owner);

/** buy / sell on the rollup. `session` is the session key's token account, or null when the wallet itself signs. */
export async function tradeIx(a: {
  side: "buy" | "sell";
  signer: PublicKey;
  owner: PublicKey;
  round: PublicKey;
  suspectId: number;
  shares: number;
  /** buy: most you will pay; sell: least you will accept. Base units. */
  bound: number;
  sessionToken: PublicKey | null;
}) {
  if (!Number.isInteger(a.shares) || a.shares < 1) throw new Error("Trade a whole number of shares.");
  const accounts = {
    signer: a.signer,
    market: P.market(a.round)[0],
    position: P.position(a.round, a.owner)[0],
    sessionToken: a.sessionToken,
  };
  const args = [a.suspectId, bigBn(u64(a.shares * 1_000_000)), bigBn(u64(a.bound))];
  return build(a.side, args, accounts);
}

/** Creates the player's USDC account if needed, then deposits into the round. */
export async function joinIxs(a: { player: PublicKey; round: PublicKey; roundId: number; depositUsdc: number }) {
  const usdc = usdcAccount(a.player);
  return [
    createAssociatedTokenAccountIdempotentInstruction(a.player, usdc, a.player, USDC_MINT),
    await build("joinRound", [bigBn(u64(Math.round(a.depositUsdc * 1_000_000)))], {
      player: a.player,
      config: P.config()[0],
      round: a.round,
      deny: P.deny(a.player)[0],
      vault: P.vault(a.round)[0],
      playerUsdc: usdc,
      position: P.position(a.round, a.player)[0],
      receipt: P.receipt(a.round, a.player)[0],
      tokenProgram: TOKEN_PROGRAM_ID,
      systemProgram: SystemProgram.programId,
    }),
  ];
}

export function delegationAccounts(pda: PublicKey, suffix: "Market" | "Position"): Acc {
  const find = (seed: string, program: PublicKey) => PublicKey.findProgramAddressSync([Buffer.from(seed), pda.toBuffer()], program)[0];
  return {
    [`buffer${suffix}`]: find("buffer", PROGRAM_ID),
    [`delegationRecord${suffix}`]: find("delegation", DELEGATION_PROGRAM),
    [`delegationMetadata${suffix}`]: find("delegation-metadata", DELEGATION_PROGRAM),
    ownerProgram: PROGRAM_ID,
    delegationProgram: DELEGATION_PROGRAM,
    systemProgram: SystemProgram.programId,
  };
}

export async function delegatePositionIx(a: { owner: PublicKey; round: PublicKey }) {
  const position = P.position(a.round, a.owner)[0];
  return build("delegatePosition", [], { owner: a.owner, round: a.round, position, ...delegationAccounts(position, "Position") });
}

export async function undelegatePositionIx(a: { payer: PublicKey; round: PublicKey; owner: PublicKey }) {
  return build("undelegatePosition", [], {
    payer: a.payer,
    position: P.position(a.round, a.owner)[0],
    sessionToken: null,
    magicProgram: MAGIC_PROGRAM,
    magicContext: MAGIC_CONTEXT,
  });
}

/** Mint the case file. Must come BEFORE `claim` in the same transaction: claiming closes the Position this reads. */
export async function mintCaseFileIx(a: { player: PublicKey; round: PublicKey; asset: PublicKey; collection: PublicKey }) {
  return build("mintCaseFile", [], {
    player: a.player,
    round: a.round,
    position: P.position(a.round, a.player)[0],
    receipt: P.receipt(a.round, a.player)[0],
    caseFile: P.caseFile(a.round, a.player)[0],
    info: P.collection()[0],
    asset: a.asset,
    collection: a.collection,
    collectionAuthority: P.collectionAuthority()[0],
    coreProgram: MPL_CORE_PROGRAM,
    systemProgram: SystemProgram.programId,
  });
}

export async function claimIx(a: { player: PublicKey; round: PublicKey }) {
  return build("claim", [], {
    player: a.player,
    round: a.round,
    vault: P.vault(a.round)[0],
    playerUsdc: usdcAccount(a.player),
    position: P.position(a.round, a.player)[0],
    receipt: P.receipt(a.round, a.player)[0],
    tokenProgram: TOKEN_PROGRAM_ID,
  });
}

/** The session-keys program's create_session_v2, valid until `validUntil` (unix seconds). Both keys sign. */
export async function createSessionIx(a: { sessionKey: PublicKey; authority: PublicKey; validUntil: number }) {
  const token = sessionTokenPda(a.sessionKey, a.authority);
  const disc = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("global:create_session_v2"))).slice(0, 8);
  const until = new Uint8Array(8);
  new DataView(until.buffer).setBigInt64(0, BigInt(a.validUntil), true);
  const data = Buffer.concat([disc, Buffer.from([1, 0]), Buffer.from([1]), until, Buffer.from([0])]);
  return new TransactionInstruction({
    programId: SESSION_PROGRAM,
    keys: [
      { pubkey: token, isSigner: false, isWritable: true },
      { pubkey: a.sessionKey, isSigner: true, isWritable: true },
      { pubkey: a.authority, isSigner: true, isWritable: true },
      { pubkey: a.authority, isSigner: true, isWritable: false },
      { pubkey: PROGRAM_ID, isSigner: false, isWritable: false },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data,
  });
}

/** A little SOL for the session key to pay its own fees if the rollup asks for it. */
export const fundSessionIx = (from: PublicKey, to: PublicKey, lamports = 3_000_000) =>
  SystemProgram.transfer({ fromPubkey: from, toPubkey: to, lamports });

const bigBn = (x: bigint) => new BN(x.toString());
