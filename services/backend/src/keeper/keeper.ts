import { DEFAULT_CONFIG, decide, type Action, type KeeperConfig, type Snapshot } from './decide';

/** The chain, as the keeper sees it. The Solana implementation is `solana.ts`; tests use a model. */
export interface Chain {
  snapshot(): Promise<Snapshot>;
  /** Sends the transaction(s) for one action. Throws if the program or the network rejects it. */
  exec(action: Exclude<Action, { kind: 'wait' } | { kind: 'done' }>, secrets?: Secret): Promise<void>;
}

export type Secret =
  | { kind: 'clue'; index: number; text: string; salt: Uint8Array }
  | { kind: 'culprit'; culprit: number; salt: Uint8Array };

/**
 * Where the plaintext lives. It is asked for a clue only at the moment that clue is due, and for the
 * culprit only once the round is Closed, so the keeper never holds an answer it is not about to publish.
 */
export interface Secrets {
  clue(index: number): Promise<{ text: string; salt: Uint8Array }>;
  culprit(): Promise<{ culprit: number; salt: Uint8Array }>;
}

export interface KeeperDeps {
  chain: Chain;
  secrets: Secrets;
  /** Unix seconds. */
  now(): number;
  sleep(ms: number): Promise<void>;
  config?: KeeperConfig;
  log?(line: string): void;
  /** Consecutive failures of the same action before the keeper gives up. */
  maxRetries?: number;
  pollMs?: number;
}

export interface KeeperReport {
  steps: Action[];
  retries: number;
  reason: string;
}

export async function runKeeper(d: KeeperDeps): Promise<KeeperReport> {
  const cfg = d.config ?? DEFAULT_CONFIG;
  const log = d.log ?? (() => {});
  const maxRetries = d.maxRetries ?? 8;
  const pollMs = d.pollMs ?? 1_000;
  const steps: Action[] = [];
  let retries = 0;
  let failures = 0;
  let lastKey = '';

  for (;;) {
    const snap = await d.chain.snapshot();
    const action = decide(snap, d.now(), cfg);

    if (action.kind === 'done') return { steps, retries, reason: action.reason };
    if (action.kind === 'wait') {
      const ms = action.until === null ? pollMs : Math.min(Math.max(action.until - d.now(), 0) * 1000, pollMs * 5);
      await d.sleep(Math.max(ms, 50));
      continue;
    }

    const key = JSON.stringify(action);
    if (key !== lastKey) failures = 0;
    lastKey = key;
    try {
      let secret: Secret | undefined;
      if (action.kind === 'release_clue') secret = { kind: 'clue', index: action.index, ...(await d.secrets.clue(action.index)) };
      if (action.kind === 'reveal') secret = { kind: 'culprit', ...(await d.secrets.culprit()) };
      await d.chain.exec(action, secret);
      steps.push(action);
      log(`${action.kind}${'index' in action ? ` ${action.index}` : ''}`);
      failures = 0;
    } catch (e) {
      // Another keeper may have done the step first, or the network hiccupped. Re-read and decide again;
      // only a step that keeps failing is a real problem.
      failures++;
      retries++;
      log(`${action.kind} failed (${failures}/${maxRetries}): ${(e as Error).message}`);
      if (failures >= maxRetries) throw new Error(`keeper stuck on ${action.kind}: ${(e as Error).message}`);
      await d.sleep(Math.min(250 * 2 ** failures, 4_000));
    }
  }
}
