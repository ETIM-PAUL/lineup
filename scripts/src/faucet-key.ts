/**
 * One-time: gives the public test-USDC faucet its own key, so the server that runs it never holds the admin key.
 * Makes keys/faucet.json if missing, moves the test mint's authority from the deployer to it, and sends it some SOL
 * for token-account rent. Safe to re-run (it skips what is already done).
 *
 *   pnpm devnet:faucet-key        then run the case service with FAUCET=1 FAUCET_KEYPAIR=keys/faucet.json
 */
import { existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AuthorityType, getMint, setAuthority } from '@solana/spl-token';
import { Keypair, LAMPORTS_PER_SOL, SystemProgram, Transaction, sendAndConfirmTransaction } from '@solana/web3.js';
import { DEPLOYER_PATH, ROOT, USDC_MINT_PATH, cluster, connections, loadKeypair } from './common';

const PATH = 'keys/faucet.json';
const FUND_SOL = Number(process.env.FAUCET_SOL ?? 0.5);

async function main() {
  if (cluster() !== 'devnet') throw new Error('The faucet is for devnet only.');
  const { base } = connections();
  const deployer = loadKeypair(DEPLOYER_PATH);
  const mint = loadKeypair(USDC_MINT_PATH).publicKey;

  if (!existsSync(resolve(ROOT, PATH))) {
    writeFileSync(resolve(ROOT, PATH), JSON.stringify(Array.from(Keypair.generate().secretKey)), { mode: 0o600 });
    console.log(`made ${PATH}`);
  }
  const faucet = loadKeypair(PATH);
  console.log(`faucet key: ${faucet.publicKey.toBase58()}`);

  const m = await getMint(base, mint);
  if (m.mintAuthority?.equals(faucet.publicKey)) console.log('mint authority is already the faucet key');
  else {
    await setAuthority(base, deployer, mint, deployer, AuthorityType.MintTokens, faucet.publicKey);
    console.log('moved the test mint authority to the faucet key');
  }
  const bal = await base.getBalance(faucet.publicKey);
  if (bal < FUND_SOL * LAMPORTS_PER_SOL * 0.9) {
    const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: deployer.publicKey, toPubkey: faucet.publicKey, lamports: Math.round(FUND_SOL * LAMPORTS_PER_SOL) - bal }));
    await sendAndConfirmTransaction(base, tx, [deployer]);
    console.log(`funded the faucet key to ${FUND_SOL} SOL`);
  }
  console.log('note: the deployer can no longer mint test USDC. Use the faucet key for that.');
}
main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
