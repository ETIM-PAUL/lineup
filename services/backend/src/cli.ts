/**
 *   CASE_VAULT_KEY=<64 hex> pnpm --filter @lineup/backend seal    seal every approved case onto the cluster
 *   CASE_VAULT_KEY=<64 hex> pnpm --filter @lineup/backend serve   serve public cards, reveal bundles and (FAUCET=1, devnet only) test USDC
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
import { parseKey, Vault } from './cases/vault';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const CASES = join(ROOT, 'packages/case-generator/cases');
const loadCases = () =>
  readdirSync(CASES).filter((f) => f.endsWith('.json')).sort().map((f) => JSON.parse(readFileSync(join(CASES, f), 'utf8')) as CaseFile);

async function main(cmd?: string) {
  const vault = new Vault(join(ROOT, 'vault'), parseKey(process.env.CASE_VAULT_KEY));
  const idl = JSON.parse(readFileSync(join(ROOT, 'target/idl/lineup.json'), 'utf8'));
  const e = endpoints[(process.env.CLUSTER as 'devnet' | 'localnet') ?? 'devnet'];
  const connection = new Connection(e.base.http, 'confirmed');
  const admin = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(join(ROOT, process.env.DEPLOYER_KEYPAIR ?? 'keys/deployer.json'), 'utf8'))));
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
  if (cmd === 'serve') {
    const cards = new Map(loadCases().filter((c) => poolErrors(c).length === 0).map((c) => [c.case_id, publicCard(c)] as const));
    const port = Number(process.env.PORT ?? 8787);
    // The faucet only runs when asked for, and only for the game's own devnet test token.
    const faucet =
      process.env.FAUCET === '1' && (process.env.CLUSTER ?? 'devnet') === 'devnet'
        ? createFaucet({
            now: Date.now,
            mintTo: solanaMinter({
              connection,
              mint: Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(join(ROOT, 'keys/usdc-mint.json'), 'utf8')))).publicKey,
              authority: admin,
            }),
          })
        : undefined;
    // The indexer follows the program's transactions and keeps leaderboards and profiles current.
    const index = new GameIndex();
    const tailer = new Tailer({ source: new SolanaSource(connection, new PublicKey(idl.address)), parse: eventParser(idl).parse, index });
    const snapshotPath = join(ROOT, 'data/index.json');
    if (existsSync(snapshotPath)) tailer.restore(readFileSync(snapshotPath, 'utf8'));
    let lastPollAt: number | null = null;
    const pollMs = Number(process.env.INDEX_POLL_MS ?? 2_000);
    tailer.run(pollMs, (e) => console.error('indexer:', e.message));
    setInterval(() => {
      lastPollAt = Math.floor(Date.now() / 1000);
      mkdirSync(join(ROOT, 'data'), { recursive: true });
      writeFileSync(snapshotPath, tailer.snapshot());
    }, 15_000);
    createCaseServer({ cards, vault, reader: chain, faucet, index, rounds: () => listRounds(connection, idl, Math.floor(Date.now() / 1000)), indexStatus: () => ({ last: tailer.last, lastPollAt }), allowOrigin: process.env.ALLOW_ORIGIN, publicBase: process.env.PUBLIC_BASE_URL }).listen(port, () => console.log(`case service on :${port} with ${cards.size} cases`));
    return;
  }
  console.log('commands: seal | serve');
}
main(process.argv[2]).catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
