/** Checks for the operator console. All pure, so they are tested without a network. */
import { timingSafeEqual } from 'node:crypto';

/** The console is a loopback-only tool. These are the three things that keep a web page from driving it. */
export function tokenOk(expected: string, header: string | undefined): boolean {
  const m = /^Bearer (.+)$/.exec(header ?? '');
  if (!m) return false;
  const a = Buffer.from(m[1]!);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** A browser always sends Origin on a cross-site request. A request with none (curl) is fine: it still needs the token. */
export function originOk(origin: string | undefined, allowed: string[]): boolean {
  return origin === undefined || allowed.includes(origin);
}

/** Refuses a request whose Host is not the loopback address, which is how DNS-rebinding reaches a local server. */
export function hostOk(host: string | undefined, port: number): boolean {
  return host === `127.0.0.1:${port}` || host === `localhost:${port}`;
}

export interface KnownCase {
  caseId: string;
  /** The vault holds this case's secrets. */
  inVault: boolean;
}

/**
 * Looks at the on-chain pool before a round is created. The draw picks any case in the pool, so a case this vault
 * cannot open would be drawn sooner or later and the round could not be revealed (players are refunded instead).
 * `problems` stop a round. `orphans` (cases this operator has never heard of) only warn: a draw removes the case it
 * picks, so an orphan costs at most one refunded round, and the operator may choose to accept that.
 * `known` is keyed by the hex of the 16-byte case id.
 */
export function checkPool(pool: Uint8Array[], known: Map<string, KnownCase>): { ok: boolean; problems: string[]; orphans: string[] } {
  const problems: string[] = [];
  const orphans: string[] = [];
  if (pool.length === 0) problems.push('The case pool is empty. Seal a case first.');
  for (const id of pool) {
    const hex = Buffer.from(id).toString('hex');
    const k = known.get(hex);
    if (!k) orphans.push(hex);
    else if (!k.inVault) problems.push(`Case ${k.caseId} is in the pool but its secrets are not in this vault. Check CASE_VAULT_KEY and the vault folder.`);
  }
  return { ok: problems.length === 0 && orphans.length === 0, problems, orphans };
}
