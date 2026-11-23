import { createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { Connection, Keypair, PublicKey, Transaction } from "@solana/web3.js";

/** The real `mintTo`: the mint authority signs and pays. */
export function solanaMinter(c: { connection: Connection; mint: PublicKey; authority: Keypair }) {
  return async (wallet: PublicKey, amount: bigint) => {
    const ata = getAssociatedTokenAddressSync(c.mint, wallet);
    const tx = new Transaction().add(
      createAssociatedTokenAccountIdempotentInstruction(c.authority.publicKey, ata, wallet, c.mint),
      createMintToInstruction(c.mint, ata, c.authority.publicKey, amount),
    );
    tx.feePayer = c.authority.publicKey;
    const { blockhash, lastValidBlockHeight } = await c.connection.getLatestBlockhash("confirmed");
    tx.recentBlockhash = blockhash;
    tx.sign(c.authority);
    const sig = await c.connection.sendRawTransaction(tx.serialize());
    const r = await c.connection.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
    if (r.value.err) throw new Error(JSON.stringify(r.value.err));
  };
}
