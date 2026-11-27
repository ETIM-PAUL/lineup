/**
 *   CASE_VAULT_KEY=<64 hex> pnpm --filter @lineup/backend seal    seal every approved case onto the cluster
 *   CASE_VAULT_KEY=<64 hex> pnpm --filter @lineup/backend serve   serve public cards, reveal bundles and (FAUCET=1, devnet only) test USDC
 *   CASE_VAULT_KEY=<64 hex> pnpm operator                         the operator console: seal cases, create rounds, run the keeper (this machine only)
 *
 * `seal` and `operator` are the only commands that load the admin key; `operator` listens on 127.0.0.1 only. `serve` is the public-facing process: it never touches the
 * admin key. The faucet runs on its own key (FAUCET_KEYPAIR), which is the test mint's authority and nothing else.
 *
 * `seal` needs the deployer funded (each Case account costs rent) and the program deployed.
 * Generate a key once with: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { poolErrors, type CaseFile } from '@lineup/case-generator';
import { endpoints } from '@lineup/shared';
import { Connection, Keypair, PublicKey } from '@solana/web3.js';
import { SolanaCaseAdmin } from './cases/chain';
import { createCaseServer, publicCard } from './cases/server';
import { createFaucet } from './faucet/faucet';
import { eventParser } from './indexer/events';
import { GameIndex } from './indexer/index-state';
import { listRounds, SolanaSource } from './indexer/solana';
import { Tailer } from './indexer/tail';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { solanaMinter } from './faucet/mint';
import { sealApprovedCase } from './cases/sealing';
import { randomBytes } from 'node:crypto';
import { createOperatorServer } from './operator/server';
import { OperatorService } from './operator/service';
import { SolanaOperator } from './operator/solana';
import { parseKey, Vault } from './cases/vault';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
// Settings can live in the repo's .env (gitignored). A variable already set in the terminal wins over the file.
if (existsSync(join(ROOT, '.env'))) process.loadEnvFile(join(ROOT, '.env'));
const CASES = join(ROOT, 'packages/case-generator/cases');
const loadCases = () =>
  readdirSync(CASES).filter((f) => f.endsWith('.json')).sort().map((f) => JSON.parse(readFileSync(join(CASES, f), 'utf8')) as CaseFile);

async function main(cmd?: string) {
  // On a host the vault and the index snapshot live on a persistent volume, so their folders can be moved.
  const dataDir = process.env.DATA_DIR ?? join(ROOT, 'data');
  const vault = new Vault(process.env.VAULT_DIR ?? join(ROOT, 'vault'), parseKey(process.env.CASE_VAULT_KEY));
  const idl = JSON.parse(readFileSync(process.env.IDL_PATH ?? join(ROOT, 'target/idl/lineup.json'), 'utf8'));
  const e = endpoints[(process.env.CLUSTER as 'devnet' | 'localnet') ?? 'devnet'];
  const connection = new Connection(process.env.BASE_RPC_URL || e.base.http, 'confirmed');
  const keyFromJson = (json?: string) => {
    if (!json) throw new Error('FAUCET_KEYPAIR=env needs FAUCET_KEYPAIR_JSON (the key as a JSON array of 64 numbers)');
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(json)));
  };
  const loadKey = (path: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(join(ROOT, path), 'utf8'))));
  // Only `seal` needs the admin key. The public server gets a throwaway one, enough to read accounts.
  const admin = cmd === 'seal' || cmd === 'operator' ? loadKey(process.env.DEPLOYER_KEYPAIR ?? 'keys/deployer.json') : Keypair.generate();
  const chain = new SolanaCaseAdmin({ idl, connection, admin });

  if (cmd === 'seal') {
    const cases = loadCases();
    let created = 0;
    for (const c of cases) {
      const why = poolErrors(c);
      if (why.length) {
        console.log(`skip ${c.case_id}: ${why[0]}`);
        continue;
      }
      const r = await sealApprovedCase(c, { vault, admin: chain });
      if (r === 'created') created++;
      console.log(`${c.case_id}: ${r}`);
    }
    console.log(`${created} created`);
    return;
  }
  if (cmd === 'operator') {
    const token = process.env.OPERATOR_TOKEN ?? randomBytes(24).toString('hex');
    const port = Number(process.env.OPERATOR_PORT ?? 8788);
    const cluster = process.env.CLUSTER ?? 'devnet';
    const er = new Connection(e.er.http, { commitment: 'confirmed', wsEndpoint: e.er.ws });
    const service = new OperatorService({ chain: new SolanaOperator({ idl, base: connection, er, admin, cluster, scan: new Connection(process.env.SCAN_RPC_URL || e.base.http, 'confirmed') }), vault, cases: loadCases() });
    const allowedOrigins = ['http://localhost:3000', 'http://127.0.0.1:3000', ...(process.env.OPERATOR_ORIGINS?.split(',').map((x) => x.trim()).filter(Boolean) ?? [])];
    createOperatorServer({ service, token, port, allowedOrigins }).listen(port, '127.0.0.1', () => {
      console.log(`operator console API on http://127.0.0.1:${port} (${cluster}), admin ${admin.publicKey.toBase58()}`);
      console.log(`operator token: ${token}`);
      console.log('Open http://localhost:3000/operator (start the web app with OPERATOR_UI=1) and paste the token.');
    });
    return;
  }
  if (cmd === 'serve') {
    const cards = new Map(loadCases().filter((c) => poolErrors(c).length === 0).map((c) => [c.case_id, publicCard(c)] as const));
    const port = Number(process.env.PORT ?? 8787);
    // The faucet only runs when asked for, and only for the game's own devnet test token.
    let faucet: ReturnType<typeof createFaucet> | undefined;
    if (process.env.FAUCET === '1' && (process.env.CLUSTER ?? 'devnet') === 'devnet') {
      if (!process.env.FAUCET_KEYPAIR) throw new Error('FAUCET=1 needs FAUCET_KEYPAIR (a key that is not the admin), or FAUCET_KEYPAIR=env with FAUCET_KEYPAIR_JSON. Run `pnpm devnet:faucet-key` once to make one.');
      const minter = process.env.FAUCET_KEYPAIR === 'env' ? keyFromJson(process.env.FAUCET_KEYPAIR_JSON) : loadKey(process.env.FAUCET_KEYPAIR);
      if (minter.publicKey.equals(await chain.adminKey())) throw new Error('FAUCET_KEYPAIR is the program admin. Use a separate key so a leak of this server cannot take over the program.');
      // The mint's public address is enough here. A host sets USDC_MINT instead of carrying the mint's key file.
      const mint = process.env.USDC_MINT ? new PublicKey(process.env.USDC_MINT) : loadKey('keys/usdc-mint.json').publicKey;
      faucet = createFaucet({
        now: Date.now,
        mintTo: solanaMinter({ connection, mint, authority: minter }),
        perIpPerDay: Number(process.env.FAUCET_PER_IP_PER_DAY ?? 5),
        // Each new wallet needs a token account (about 0.002 SOL); stop before the faucet's own SOL runs dry.
        canAfford: async () => (await connection.getBalance(minter.publicKey)) >= 50_000_000,
      });
    }
    // The indexer follows the program's transactions and keeps leaderboards and profiles current.
    const index = new GameIndex();
    const tailer = new Tailer({ source: new SolanaSource(connection, new PublicKey(idl.address)), parse: eventParser(idl).parse, index });
    const snapshotPath = join(dataDir, 'index.json');
    if (existsSync(snapshotPath)) tailer.restore(readFileSync(snapshotPath, 'utf8'));
    let lastPollAt: number | null = null;
    const pollMs = Number(process.env.INDEX_POLL_MS ?? 2_000);
    tailer.run(pollMs, (e) => console.error('indexer:', e.message));
    setInterval(() => {
      lastPollAt = Math.floor(Date.now() / 1000);
      mkdirSync(dataDir, { recursive: true });
      writeFileSync(snapshotPath, tailer.snapshot());
    }, 15_000);
    createCaseServer({ cards, vault, reader: chain, faucet, index, rounds: () => listRounds(connection, idl, Math.floor(Date.now() / 1000)), indexStatus: () => ({ last: tailer.last, lastPollAt }), allowOrigin: process.env.ALLOW_ORIGIN, publicBase: process.env.PUBLIC_BASE_URL, trustProxy: process.env.TRUST_PROXY === '1' }).listen(port, () => console.log(`case service on :${port} with ${cards.size} cases`));
    return;
  }
  console.log('commands: seal | serve | operator');
}
main(process.argv[2]).catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
