/**
 * Test-USDC faucet for devnet. Mints a fixed amount of the game's test token to a wallet, with a per-wallet
 * cooldown and a daily cap, so a public page cannot drain the mint authority or flood the round with funds.
 * The token is the project's own devnet mint. It has no value.
 */
import { PublicKey } from "@solana/web3.js";

export interface FaucetDeps {
  /** Mints `amount` base units of test USDC to the wallet's token account (creating it if needed). */
  mintTo(wallet: PublicKey, amount: bigint): Promise<void>;
  now(): number;
  amount?: bigint;
  cooldownMs?: number;
  /** Most the faucet will hand out per rolling day, in base units. */
  dailyCap?: bigint;
  /** Most wallets one network address may fund per rolling day. A fresh wallet is free, so this is what limits farming. */
  perIpPerDay?: number;
  /** False when the faucet's own SOL is too low to pay for new token accounts; it then stops instead of draining it. */
  canAfford?: () => Promise<boolean>;
}

export type FaucetResult = { status: 200; body: { ok: true; amount: string } } | { status: 400 | 429 | 500; body: { error: string } };

export function createFaucet(d: FaucetDeps) {
  const amount = d.amount ?? 100_000_000n;
  const cooldown = d.cooldownMs ?? 60 * 60 * 1000;
  const dailyCap = d.dailyCap ?? 20_000_000_000n;
  const last = new Map<string, number>();
  const day: { at: number; total: bigint }[] = [];
  const perIp = d.perIpPerDay ?? 5;
  const byIp = new Map<string, number[]>();
  const DAY = 24 * 60 * 60 * 1000;

  return async (body: unknown, ip?: string): Promise<FaucetResult> => {
    const w = (body as { wallet?: unknown } | null)?.wallet;
    let wallet: PublicKey;
    try {
      if (typeof w !== "string" || w.length > 60) throw new Error("bad");
      wallet = new PublicKey(w);
      if (!PublicKey.isOnCurve(wallet.toBytes())) throw new Error("off curve");
    } catch {
      return { status: 400, body: { error: "That is not a wallet address." } };
    }
    const now = d.now();
    const key = wallet.toBase58();
    if (last.size > 10_000) for (const [k, t] of last) if (now - t >= cooldown) last.delete(k);
    const prev = last.get(key);
    if (prev !== undefined && now - prev < cooldown) {
      const mins = Math.ceil((cooldown - (now - prev)) / 60_000);
      return { status: 429, body: { error: `You already got test USDC. Try again in ${mins} minute${mins === 1 ? "" : "s"}.` } };
    }
    if (ip) {
      const hits = (byIp.get(ip) ?? []).filter((t) => now - t < DAY);
      byIp.set(ip, hits);
      if (hits.length >= perIp) return { status: 429, body: { error: "This connection has asked for a lot of test USDC today. Try again tomorrow." } };
    }
    while (day.length && now - day[0]!.at > DAY) day.shift();
    const used = day.reduce((a, x) => a + x.total, 0n);
    if (used + amount > dailyCap) return { status: 429, body: { error: "The faucet is empty for today. Try again tomorrow." } };

    if (d.canAfford && !(await d.canAfford())) return { status: 429, body: { error: "The faucet is out of SOL for today. Try again later." } };

    // Reserve before minting so two simultaneous requests cannot both pass the cooldown.
    last.set(key, now);
    day.push({ at: now, total: amount });
    if (ip) byIp.get(ip)!.push(now);
    try {
      await d.mintTo(wallet, amount);
    } catch {
      last.delete(key);
      day.pop();
      if (ip) byIp.get(ip)!.pop();
      return { status: 500, body: { error: "The faucet could not send funds. Try again shortly." } };
    }
    return { status: 200, body: { ok: true, amount: amount.toString() } };
  };
}
