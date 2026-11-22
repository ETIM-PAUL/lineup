import type { Secrets } from '../keeper/keeper';
import type { Vault } from './vault';

export interface ReleaseOptions {
  caseId: string;
  startTs: number;
  intervalSecs: number;
  /** Unix seconds. */
  now(): number;
  /** True once the round is Closed or later on chain. */
  roundIsClosed(): Promise<boolean>;
}

/**
 * The keeper's `Secrets`, backed by the vault and gated by time. The gate is here, not just in the keeper's
 * scheduling, so a bug or a second caller cannot get a clue's plaintext before it is due: the vault is not even
 * opened for it. Clue i is due at `startTs + i * intervalSecs` (the same rule as `Market::clue_due`).
 */
export function releaseSecrets(vault: Vault, o: ReleaseOptions): Secrets {
  return {
    async clue(i) {
      const due = o.startTs + i * o.intervalSecs;
      if (!Number.isInteger(i) || i < 0 || i > 7) throw new Error('clue index must be 0 to 7');
      if (o.now() < due) throw new Error(`clue ${i} is not due for ${due - o.now()} s`);
      return vault.clue(o.caseId, i);
    },
    async culprit() {
      if (!(await o.roundIsClosed())) throw new Error('the culprit is only opened once the round is closed');
      const { culprit, salt } = vault.culprit(o.caseId);
      return { culprit, salt };
    },
  };
}
