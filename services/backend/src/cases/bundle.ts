/**
 * What is published at reveal: the culprit and its salt, every clue's text and salt, and the write-up. Anyone can
 * recompute the nine hashes and compare them with the commitments sealed on chain before the round.
 */
import { caseIdFromString, clueCommit, culpritCommit } from '@lineup/shared/commit';
import type { OnchainCase } from './sealing';
import type { Vault } from './vault';

export interface RevealBundle {
  case_id: string;
  culprit: number;
  culprit_salt: string;
  clues: { index: number; text: string; salt: string }[];
  solution: { explanation: string; clue_notes: string[]; attributes: unknown };
}

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

export function buildBundle(vault: Vault, caseId: string): RevealBundle {
  const { culprit, salt } = vault.culprit(caseId);
  const sol = vault.solution(caseId);
  return {
    case_id: caseId,
    culprit,
    culprit_salt: hex(salt),
    clues: Array.from({ length: 8 }, (_, index) => {
      const c = vault.clue(caseId, index);
      return { index, text: c.text, salt: hex(c.salt) };
    }),
    solution: { explanation: sol.explanation, clue_notes: sol.clueNotes, attributes: sol.attributes },
  };
}

/** Empty when every hash in the bundle matches the chain. Pure, so the web app can run the same check. */
export function verifyBundle(b: RevealBundle, onchain: Pick<OnchainCase, 'culpritCommit' | 'clueCommits'>): string[] {
  const problems: string[] = [];
  const id16 = caseIdFromString(b.case_id);
  const eq = (a: Uint8Array, c: Uint8Array) => Buffer.compare(Buffer.from(a), Buffer.from(c)) === 0;
  try {
    if (!eq(culpritCommit(id16, b.culprit, Buffer.from(b.culprit_salt, 'hex')), onchain.culpritCommit)) problems.push('culprit does not match its commitment');
  } catch (e) {
    problems.push(`culprit: ${(e as Error).message}`);
  }
  if (b.clues.length !== 8) problems.push('a bundle needs 8 clues');
  for (const c of b.clues) {
    try {
      const want = onchain.clueCommits[c.index];
      if (!want || !eq(clueCommit(id16, c.index, Buffer.from(c.salt, 'hex'), c.text), want)) problems.push(`clue ${c.index} does not match its commitment`);
    } catch (e) {
      problems.push(`clue ${c.index}: ${(e as Error).message}`);
    }
  }
  return problems;
}

/**
 * During a round: do the clue texts the Market shows match the sealed hashes? Uses the vault's salts, so only the
 * operator can run it. This is the "text matches its onchain hash" check.
 */
export function auditReleased(vault: Vault, caseId: string, onchain: Pick<OnchainCase, 'clueCommits'>, shown: (string | null)[]): string[] {
  const id16 = caseIdFromString(caseId);
  const problems: string[] = [];
  shown.forEach((text, i) => {
    if (text === null) return;
    const s = vault.clue(caseId, i);
    const ok = Buffer.compare(clueCommit(id16, i, s.salt, text), Buffer.from(onchain.clueCommits[i]!)) === 0;
    if (!ok) problems.push(`clue ${i} shown on the Market does not match its onchain hash`);
  });
  return problems;
}
