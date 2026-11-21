/**
 * One-time devnet setup: checks the project wallet, creates our own 6-decimal test USDC mint
 * (we control the mint authority so the phase 18 faucet button can mint to players),
 * and mints some to the deployer. Safe to re-run.
 *
 *   pnpm devnet:setup
 */
import { LAMPORTS_PER_SOL } from '@solana/web3.js';
import {
  TOKEN_PROGRAM_ID,
  createMint,
  getMint,
  getOrCreateAssociatedTokenAccount,
  mintTo,
} from '@solana/spl-token';
import { USDC_DECIMALS } from '@lineup/shared';
import { DEPLOYER_PATH, USDC_MINT_PATH, cluster, connections, loadKeypair } from './common';

const MINT_TO_DEPLOYER_USDC = 1_000_000;

async function main() {
  const c = cluster();
  const { base } = connections(c);
  const deployer = loadKeypair(DEPLOYER_PATH);
  const mintKp = loadKeypair(USDC_MINT_PATH);

  const bal = await base.getBalance(deployer.publicKey);
  console.log(`cluster:  ${c}`);
  console.log(`deployer: ${deployer.publicKey.toBase58()}  (${bal / LAMPORTS_PER_SOL} SOL)`);
  if (bal < 0.05 * LAMPORTS_PER_SOL) {
    throw new Error('deployer has no SOL. Fund it on devnet (solana airdrop, or https://faucet.solana.com).');
  }

  const existing = await base.getAccountInfo(mintKp.publicKey);
  if (!existing) {
    await createMint(base, deployer, deployer.publicKey, null, USDC_DECIMALS, mintKp, undefined, TOKEN_PROGRAM_ID);
    console.log(`created test USDC mint ${mintKp.publicKey.toBase58()}`);
  } else {
    const m = await getMint(base, mintKp.publicKey);
    console.log(`test USDC mint exists ${mintKp.publicKey.toBase58()} (decimals ${m.decimals}, supply ${m.supply})`);
  }

  const ata = await getOrCreateAssociatedTokenAccount(base, deployer, mintKp.publicKey, deployer.publicKey);
  if (ata.amount === 0n) {
    await mintTo(base, deployer, mintKp.publicKey, ata.address, deployer, BigInt(MINT_TO_DEPLOYER_USDC) * 10n ** BigInt(USDC_DECIMALS));
    console.log(`minted ${MINT_TO_DEPLOYER_USDC} test USDC to ${ata.address.toBase58()}`);
  } else {
    console.log(`deployer already holds ${Number(ata.amount) / 10 ** USDC_DECIMALS} test USDC`);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
