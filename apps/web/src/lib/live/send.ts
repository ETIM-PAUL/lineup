import { Connection, Keypair, Transaction, type TransactionInstruction } from "@solana/web3.js";

export type Signer = { publicKey: import("@solana/web3.js").PublicKey; sign(tx: Transaction): Promise<Transaction> };

/** A signer for a locally held key (the session key). */
export const keySigner = (kp: Keypair): Signer => ({
  publicKey: kp.publicKey,
  sign: async (tx) => {
    tx.partialSign(kp);
    return tx;
  },
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Rollup transactions skip preflight (the rollup has none worth waiting for) and confirm by polling. */
export async function sendEr(er: Connection, ixs: TransactionInstruction[], feePayer: Signer, extra: Keypair[] = []): Promise<string> {
  const tx = new Transaction().add(...ixs);
  tx.feePayer = feePayer.publicKey;
  tx.recentBlockhash = (await er.getLatestBlockhash()).blockhash;
  extra.forEach((k) => tx.partialSign(k));
  const signed = await feePayer.sign(tx);
  const sig = await er.sendRawTransaction(signed.serialize(), { skipPreflight: true });
  for (let i = 0; i < 60; i++) {
    const s = (await er.getSignatureStatuses([sig])).value[0];
    if (s?.err) throw new Error(`rollup rejected the transaction: ${JSON.stringify(s.err)}`);
    if (s && (s.confirmationStatus === "confirmed" || s.confirmationStatus === "finalized")) return sig;
    await sleep(400);
  }
  throw new Error("The rollup did not confirm in time. Check your position before trying again.");
}

export async function sendBase(base: Connection, ixs: TransactionInstruction[], feePayer: Signer, extra: Keypair[] = []): Promise<string> {
  const tx = new Transaction().add(...ixs);
  tx.feePayer = feePayer.publicKey;
  const { blockhash, lastValidBlockHeight } = await base.getLatestBlockhash("confirmed");
  tx.recentBlockhash = blockhash;
  extra.forEach((k) => tx.partialSign(k));
  const signed = await feePayer.sign(tx);
  const sig = await base.sendRawTransaction(signed.serialize(), { preflightCommitment: "confirmed" });
  const r = await base.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
  if (r.value.err) throw new Error(`transaction failed: ${JSON.stringify(r.value.err)}`);
  return sig;
}
