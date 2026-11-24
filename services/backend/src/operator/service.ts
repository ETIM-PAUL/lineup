/**
 * The operator's actions: seal cases, create a round, keep it running, top up the bond, pause the program.
 *
 * The chain is injected, so everything here is tested against a model. The Solana implementation is `solana.ts`.
 * One action runs at a time; a second one is refused rather than queued, so two clicks never send two rounds.
 */
import type { CaseFile } from '@lineup/case-generator';
import { poolErrors } from '@lineup/case-generator';
import { CLUE_INTERVAL_SECS } from '@lineup/shared';
import { caseIdFromString } from '@lineup/shared/commit';
import { DEFAULT_CONFIG, type KeeperConfig } from '../keeper/decide';
import type { Secrets } from '../keeper/keeper';
import type { RoundInfo } from '../indexer/solana';
import { releaseSecrets } from '../cases/release';
import { sealApprovedCase, type CaseAdmin } from '../cases/sealing';
import type { Vault } from '../cases/vault';
import { checkPool, type KnownCase } from './guards';

export interface ChainStatus {
  cluster: string;
  admin: string;
  sol: number;
  paused: boolean;
  nextRoundId: number;
  /** Test-token balance of the treasury account, in micro-USDC. */
  treasuryMicro: string;
  bond: { perRoundMicro: string; reservedMicro: string; vaultMicro: string } | null;
}

export interface OperatorChain extends CaseAdmin {
  status(): Promise<ChainStatus>;
  readPool(): Promise<Uint8Array[]>;
  rounds(): Promise<RoundInfo[]>;
  /** Creates the next round to start `startInSecs` from now. */
  createRound(startInSecs: number): Promise<{ roundId: number }>;
  /** The 16-byte id of the case drawn for a round, or null before the draw. */
  roundCase(roundId: number): Promise<Uint8Array | null>;
  roundClosed(roundId: number): Promise<boolean>;
  fundBond(micro: bigint): Promise<void>;
  setPaused(paused: boolean): Promise<void>;
  /** Runs the keeper for one round until it is finished. Resolves with the reason it stopped. */
  runKeeper(o: { roundId: number; secrets: Secrets; config: KeeperConfig; log: (line: string) => void }): Promise<string>;
}

export class OperatorError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface KeeperRun {
  roundId: number;
  state: 'running' | 'done' | 'failed';
  reason: string | null;
  log: string[];
}

export interface OperatorDeps {
  chain: OperatorChain;
  vault: Vault;
  cases: CaseFile[];
  now?: () => number;
}

const MIN_START_SECS = 120;
const MAX_START_SECS = 3600;
const LOG_KEEP = 200;

/** Opens the drawn case's secrets, and only once the draw has happened. Asking again after a failure retries. */
export function drawnSecrets(
  d: { vault: Vault; resolveCase: () => Promise<string>; startTs: number; now: () => number; roundIsClosed: () => Promise<boolean> },
): Secrets {
  let inner: Promise<Secrets> | null = null;
  const get = () => {
    inner ??= d
      .resolveCase()
      .then((caseId) => releaseSecrets(d.vault, { caseId, startTs: d.startTs, intervalSecs: CLUE_INTERVAL_SECS, now: d.now, roundIsClosed: d.roundIsClosed }));
    return inner.catch((e) => {
      inner = null;
      throw e;
    });
  };
  return {
    clue: async (i) => (await get()).clue(i),
    culprit: async () => (await get()).culprit(),
  };
}

export class OperatorService {
  private readonly keepers = new Map<number, KeeperRun>();
  private busy: string | null = null;
  private readonly now: () => number;

  constructor(private readonly d: OperatorDeps) {
    this.now = d.now ?? (() => Math.floor(Date.now() / 1000));
  }

  private approved() {
    return this.d.cases.filter((c) => poolErrors(c).length === 0);
  }

  private known(): Map<string, KnownCase> {
    return new Map(
      this.d.cases.map((c) => [Buffer.from(caseIdFromString(c.case_id)).toString('hex'), { caseId: c.case_id, inVault: this.d.vault.has(c.case_id) }] as const),
    );
  }

  private async exclusive<T>(what: string, fn: () => Promise<T>): Promise<T> {
    if (this.busy) throw new OperatorError(409, `Wait for "${this.busy}" to finish first.`);
    this.busy = what;
    try {
      return await fn();
    } finally {
      this.busy = null;
    }
  }

  async status() {
    const { chain } = this.d;
    const [chainStatus, pool, rounds] = await Promise.all([chain.status(), chain.readPool(), chain.rounds()]);
    const inPool = new Set(pool.map((id) => Buffer.from(id).toString('hex')));
    const cases = await Promise.all(
      this.d.cases.map(async (c) => {
        const id16 = caseIdFromString(c.case_id);
        const blocker = poolErrors(c)[0] ?? null;
        const onchain = blocker ? null : await chain.fetchCase(id16);
        return {
          caseId: c.case_id,
          title: c.title,
          /** Why this case cannot be sealed yet (usually: no human reviewer has approved it). */
          blocker,
          sealed: onchain !== null,
          status: onchain?.status ?? null,
          inPool: inPool.has(Buffer.from(id16).toString('hex')),
          inVault: this.d.vault.has(c.case_id),
        };
      }),
    );
    const poolCheck = checkPool(pool, this.known());
    return {
      ...chainStatus,
      busy: this.busy,
      cases,
      pool: { size: pool.length, ok: poolCheck.ok, problems: poolCheck.problems, orphans: poolCheck.orphans },
      rounds: rounds.slice(0, 8),
      keepers: [...this.keepers.values()].map((k) => ({ ...k, log: k.log.slice(-40) })),
    };
  }

  /** Seals every approved case that is not on chain yet. Safe to repeat: a sealed case is left alone. */
  seal() {
    if (this.approved().length === 0) {
      throw new OperatorError(409, 'No case is approved yet. A person has to read a case and approve it: pnpm cases approve <case id> "<your name>".');
    }
    return this.exclusive('sealing cases', async () => {
      const results: { caseId: string; result: string }[] = [];
      for (const c of this.approved()) {
        try {
          results.push({ caseId: c.case_id, result: await sealApprovedCase(c, { vault: this.d.vault, admin: this.d.chain }) });
        } catch (e) {
          results.push({ caseId: c.case_id, result: `failed: ${(e as Error).message}` });
        }
      }
      return results;
    });
  }

  createRound(startInSecs = 240, o: { acceptOrphans?: boolean } = {}) {
    if (!Number.isInteger(startInSecs) || startInSecs < MIN_START_SECS || startInSecs > MAX_START_SECS) {
      throw new OperatorError(400, `Start time must be ${MIN_START_SECS} to ${MAX_START_SECS} seconds from now.`);
    }
    return this.exclusive('creating a round', async () => {
      const { chain } = this.d;
      const [st, pool] = await Promise.all([chain.status(), chain.readPool()]);
      if (st.paused) throw new OperatorError(409, 'The program is paused. Unpause it first.');
      const check = checkPool(pool, this.known());
      if (check.problems.length) throw new OperatorError(409, check.problems.join(' '));
      if (check.orphans.length && !o.acceptOrphans) {
        throw new OperatorError(409, `The pool holds ${check.orphans.length} case(s) this operator cannot reveal. If one is drawn, the round is refunded. Accept that risk to continue.`);
      }
      if (st.bond && BigInt(st.bond.perRoundMicro) > 0n) {
        const free = BigInt(st.bond.vaultMicro) - BigInt(st.bond.reservedMicro);
        if (free < BigInt(st.bond.perRoundMicro)) {
          const short = BigInt(st.bond.perRoundMicro) - free;
          throw new OperatorError(409, `The bond is ${Number(short) / 1e6} USDC short of covering another round. Fund it first.`);
        }
      }
      const { roundId } = await chain.createRound(startInSecs);
      this.startKeeper(roundId, { ...DEFAULT_CONFIG, drawLeadSecs: Math.max(30, Math.min(120, startInSecs - 60)) });
      return { roundId };
    });
  }

  /** Starts (or restarts, after the console was closed) the keeper for a round. It works out the case by itself. */
  async resumeKeeper(roundId: number) {
    const rounds = await this.d.chain.rounds();
    if (!rounds.some((r) => r.roundId === roundId)) throw new OperatorError(404, `There is no round ${roundId}.`);
    if (this.keepers.get(roundId)?.state === 'running') throw new OperatorError(409, `The keeper is already running for round ${roundId}.`);
    this.startKeeper(roundId, DEFAULT_CONFIG);
  }

  private startKeeper(roundId: number, config: KeeperConfig) {
    const run: KeeperRun = { roundId, state: 'running', reason: null, log: [] };
    this.keepers.set(roundId, run);
    const log = (line: string) => {
      run.log.push(`${new Date().toISOString().slice(11, 19)} ${line}`);
      if (run.log.length > LOG_KEEP) run.log.splice(0, run.log.length - LOG_KEEP);
    };
    const { chain, vault } = this.d;
    const known = new Map([...this.known()].map(([hex, k]) => [hex, k.caseId] as const));
    void (async () => {
      const rounds = await chain.rounds();
      const startTs = rounds.find((r) => r.roundId === roundId)?.startTs;
      if (startTs === undefined) throw new Error(`round ${roundId} not found`);
      const secrets = drawnSecrets({
        vault,
        now: this.now,
        startTs,
        roundIsClosed: () => chain.roundClosed(roundId),
        resolveCase: async () => {
          const id = await chain.roundCase(roundId);
          if (!id) throw new Error('the case is not drawn yet');
          const caseId = known.get(Buffer.from(id).toString('hex'));
          if (!caseId) throw new Error('the drawn case is not one this operator holds. Refund the round with: pnpm --filter @lineup/scripts refund-round');
          return caseId;
        },
      });
      return chain.runKeeper({ roundId, secrets, config, log });
    })().then(
      (reason) => {
        run.state = 'done';
        run.reason = reason;
        log(`finished: ${reason}`);
      },
      (e: Error) => {
        run.state = 'failed';
        run.reason = e.message;
        log(`stopped: ${e.message}`);
      },
    );
  }

  fundBond(usdc: number) {
    if (!Number.isFinite(usdc) || usdc <= 0 || usdc > 10_000) throw new OperatorError(400, 'Enter an amount between 0 and 10,000 USDC.');
    return this.exclusive('funding the bond', () => this.d.chain.fundBond(BigInt(Math.round(usdc * 1e6))));
  }

  setPaused(paused: boolean) {
    if (typeof paused !== 'boolean') throw new OperatorError(400, 'paused must be true or false.');
    return this.exclusive(paused ? 'pausing' : 'unpausing', () => this.d.chain.setPaused(paused));
  }
}
