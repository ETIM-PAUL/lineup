import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Keypair, Connection } from '@solana/web3.js';
import { endpoints, type Cluster } from '@lineup/shared';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
// Settings can live in the repo's .env (gitignored). A variable already set in the terminal wins over the file.
if (existsSync(resolve(ROOT, '.env'))) process.loadEnvFile(resolve(ROOT, '.env'));

export function loadKeypair(path: string): Keypair {
  const abs = resolve(ROOT, path);
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(abs, 'utf8'))));
}

export const DEPLOYER_PATH = process.env.DEPLOYER_KEYPAIR ?? 'keys/deployer.json';
export const USDC_MINT_PATH = 'keys/usdc-mint.json';

export function cluster(): Cluster {
  const c = process.env.CLUSTER ?? 'devnet';
  if (c !== 'devnet' && c !== 'localnet') throw new Error(`CLUSTER must be devnet or localnet, got ${c}`);
  return c;
}

export function connections(c: Cluster = cluster()) {
  const e = endpoints[c];
  return {
    base: new Connection(process.env.BASE_RPC_URL || e.base.http, { commitment: 'confirmed', wsEndpoint: e.base.ws }),
    er: new Connection(e.er.http, { commitment: 'confirmed', wsEndpoint: e.er.ws }),
    erValidator: e.er.validator,
  };
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function until<T>(
  label: string,
  fn: () => Promise<T | null | undefined | false>,
  timeoutMs = 60_000,
  everyMs = 500,
): Promise<T> {
  const start = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for: ${label}`);
    await sleep(everyMs);
  }
}
