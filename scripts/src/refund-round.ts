/**
 * Plays the refund path of a round nobody revealed: waits for the reveal timeout, opens the refund, refunds every
 * trader saved by `devnet:round`, and shows what the operator bond paid them.
 *
 *   ROUND=3 pnpm --filter @lineup/scripts refund-round
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AnchorProvider, Program, type Idl } from '@anchor-lang/core';
import { TOKEN_PROGRAM_ID, getAccount, getAssociatedTokenAddressSync } from '@solana/spl-token';
import { Keypair, PublicKey, Transaction, type TransactionInstruction } from '@solana/web3.js';
import { pdas } from '@lineup/shared/accounts';
import { DEPLOYER_PATH, ROOT, cluster, connections, loadKeypair, sleep } from './common';

const idl = JSON.parse(readFileSync(resolve(ROOT, 'target/idl/lineup.json'), 'utf8')) as Idl;
const P = pdas(new PublicKey(idl.address));
const roundId = BigInt(process.env.ROUND ?? 3);
const wallet = (kp: Keypair) => ({ publicKey: kp.publicKey, signTransaction: async <T>(t: T) => t, signAllTransactions: async <T>(t: T[]) => t });
const usdc = (n: bigint) => (Number(n) / 1e6).toFixed(2);

async function main() {
  const { base } = connections(cluster());
  const payer = loadKeypair(DEPLOYER_PATH);
  const prog = new Program(idl, new AnchorProvider(base, wallet(payer) as never, { commitment: 'confirmed' }));
  const acc = prog.account as unknown as Record<string, { fetch(k: PublicKey): Promise<any> }>;
  const send = async (signer: Keypair, ix: TransactionInstruction) => {
    const tx = new Transaction().add(ix);
    tx.feePayer = signer.publicKey;
    const { blockhash, lastValidBlockHeight } = await base.getLatestBlockhash('confirmed');
    tx.recentBlockhash = blockhash;
    tx.sign(signer);
    const sig = await base.sendRawTransaction(tx.serialize());
    const r = await base.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, 'confirmed');
    if (r.value.err) throw new Error(JSON.stringify(r.value.err));
  };
  const m = (name: string, args: unknown[], a: Record<string, PublicKey>) =>
    ((prog.methods as any)[name](...args).accountsPartial(a) as { instruction(): Promise<TransactionInstruction> }).instruction();

  const [config] = P.config();
  const [round] = P.round(roundId);
  const cfg = await acc.config!.fetch(config);
  let r = await acc.round!.fetch(round);
  console.log(`round ${roundId}: state ${Object.keys(r.state)[0]}, ${r.players} players, ${usdc(BigInt(r.totalDeposited.toString()))} USDC deposited`);

  const opensAt = Number(r.endTs.toString()) + Number(cfg.revealTimeoutSecs);
  for (;;) {
    const now = (await base.getBlockTime(await base.getSlot('confirmed'))) ?? Math.floor(Date.now() / 1000);
    if (now > opensAt) break;
    console.log(`  refund opens in ${opensAt - now + 1} s`);
    await sleep(Math.min((opensAt - now + 1) * 1000, 30_000));
  }

  const bondBefore = await getAccount(base, P.bondVault()[0]);
  const rb0 = await acc.roundBond!.fetch(P.roundBond(round)[0]);
  console.log(`bond vault ${usdc(bondBefore.amount)} USDC, this round pledged ${usdc(BigInt(rb0.pledge.toString()))}`);

  if (Object.keys(r.state)[0] !== 'refund') {
    await send(payer, await m('openRefund', [], { config, round }));
    console.log('refund opened by the deployer (anyone could do it)');
  }

  const traders = JSON.parse(readFileSync(resolve(ROOT, 'target/round-traders.json'), 'utf8')) as { trader: number[] }[];
  const mint = new PublicKey((cfg as { usdcMint: PublicKey }).usdcMint);
  let bonus = 0n;
  for (const t of traders) {
    const kp = Keypair.fromSecretKey(Uint8Array.from(t.trader));
    const ata = getAssociatedTokenAddressSync(mint, kp.publicKey);
    const before = (await getAccount(base, ata)).amount;
    await send(
      kp,
      await m('refund', [], {
        player: kp.publicKey, round, vault: P.vault(round)[0], playerUsdc: ata, receipt: P.receipt(round, kp.publicKey)[0],
        bond: P.bond()[0], bondVault: P.bondVault()[0], roundBond: P.roundBond(round)[0], tokenProgram: TOKEN_PROGRAM_ID,
      }),
    );
    const got = (await getAccount(base, ata)).amount - before;
    bonus += got - 50n * 1_000_000n;
    console.log(`  ${kp.publicKey.toBase58().slice(0, 6)}… got ${usdc(got)} USDC (deposit 50.00 + bond ${usdc(got - 50_000_000n)})`);
  }
  const bondAfter = await getAccount(base, P.bondVault()[0]);
  const bond = await acc.bond!.fetch(P.bond()[0]);
  const rb1 = await acc.roundBond!.fetch(P.roundBond(round)[0]);
  console.log(`bond vault ${usdc(bondBefore.amount)} -> ${usdc(bondAfter.amount)}; reserved ${usdc(BigInt(bond.reserved.toString()))}; round pledge left ${usdc(BigInt(rb1.left.toString()))}`);
  const ok = bondBefore.amount - bondAfter.amount === bonus && bonus === BigInt(rb0.pledge.toString()) && BigInt(rb1.left.toString()) === 0n;
  console.log(ok ? 'PASS: no reveal, so every player got their deposit back and the whole pledge was split by deposit.' : 'CHECK: the bond numbers do not match what the rules say.');
  process.exit(ok ? 0 : 1);
}
main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
