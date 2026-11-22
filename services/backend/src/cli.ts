/**
 *   CASE_VAULT_KEY=<64 hex> pnpm --filter @lineup/backend seal    seal every approved case onto the cluster
 *   CASE_VAULT_KEY=<64 hex> pnpm --filter @lineup/backend serve   serve public cards and reveal bundles
 *
 * `seal` needs the deployer funded (each Case account costs rent) and the program deployed.
 * Generate a key once with: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { poolErrors, type CaseFile } from '@lineup/case-generator';
import { endpoints } from '@lineup/shared';
import { Connection, Keypair } from '@solana/web3.js';
import { SolanaCaseAdmin } from './cases/chain';
import { createCaseServer, publicCard } from './cases/server';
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
    createCaseServer({ cards, vault, reader: chain }).listen(port, () => console.log(`case service on :${port} with ${cards.size} cases`));
    return;
  }
  console.log('commands: seal | serve');
}
main(process.argv[2]).catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
