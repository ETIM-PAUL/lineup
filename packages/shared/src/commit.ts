/**
 * Sealing side of commit-reveal (spec: docs/phase-02 section 3). Node only (uses node:crypto), so it is a
 * subpath export: `@lineup/shared/commit`. The onchain twin is programs/lineup/src/commit.rs, and both
 * are tested against packages/shared/test-vectors/commit.json, generated independently with Python.
 *
 *   case_id        = sha256(utf8(case_id_string))[0..16]
 *   culprit_commit = sha256("lineup:culprit:v1" || case_id || culprit_id (u8) || salt (32B))
 *   clue_commit(i) = sha256("lineup:clue:v1"    || case_id || i (u8) || salt_i (32B) || utf8(NFC(text)))
 */
import { createHash, randomBytes } from 'node:crypto';

export const CULPRIT_TAG = Buffer.from('lineup:culprit:v1');
export const CLUE_TAG = Buffer.from('lineup:clue:v1');
export const CLUE_COUNT = 8;
export const NUM_SUSPECTS = 4;
export const MAX_CLUE_BYTES = 200;

const sha = (...parts: Uint8Array[]): Buffer => {
  const h = createHash('sha256');
  for (const p of parts) h.update(p);
  return h.digest();
};

/** Clue text exactly as it is hashed and later released: NFC-normalised UTF-8. */
export const clueBytes = (text: string): Buffer => Buffer.from(text.normalize('NFC'), 'utf8');

export const caseIdFromString = (caseId: string): Buffer => sha(Buffer.from(caseId, 'utf8')).subarray(0, 16);

export const culpritCommit = (caseId16: Uint8Array, culprit: number, salt: Uint8Array): Buffer => {
  assertLen(caseId16, 16, 'case id');
  assertLen(salt, 32, 'salt');
  if (!Number.isInteger(culprit) || culprit < 0 || culprit >= NUM_SUSPECTS) throw new Error('culprit must be 0 to 3');
  return sha(CULPRIT_TAG, caseId16, Uint8Array.of(culprit), salt);
};

export const clueCommit = (caseId16: Uint8Array, index: number, salt: Uint8Array, text: string): Buffer => {
  assertLen(caseId16, 16, 'case id');
  assertLen(salt, 32, 'salt');
  if (!Number.isInteger(index) || index < 0 || index >= CLUE_COUNT) throw new Error('clue index must be 0 to 7');
  return sha(CLUE_TAG, caseId16, Uint8Array.of(index), salt, clueBytes(text));
};

export const verifyCulprit = (commit: Uint8Array, caseId16: Uint8Array, culprit: number, salt: Uint8Array) =>
  Buffer.compare(culpritCommit(caseId16, culprit, salt), commit) === 0;

export const verifyClue = (commit: Uint8Array, caseId16: Uint8Array, index: number, salt: Uint8Array, text: string) =>
  Buffer.compare(clueCommit(caseId16, index, salt, text), commit) === 0;

function assertLen(b: Uint8Array, n: number, what: string) {
  if (b.length !== n) throw new Error(`${what} must be ${n} bytes, got ${b.length}`);
}

export interface SealableCase {
  case_id: string;
  culprit: number;
  clues: { index: number; text: string }[];
}

export interface SealedCase {
  /** Safe to put onchain: arguments for `create_case`. */
  publicPart: { caseId16: Buffer; culpritCommit: Buffer; clueCommits: Buffer[] };
  /** NEVER commit or publish. Keep encrypted until each item is due (phase 12). */
  secrets: { culprit: number; culpritSalt: Buffer; clueSalts: Buffer[]; clueTexts: string[] };
}

/** Seals a case: one random salt per commitment, NFC text, and the nine hashes. */
export function sealCase(c: SealableCase, rng: (n: number) => Buffer = randomBytes): SealedCase {
  if (c.clues.length !== CLUE_COUNT) throw new Error(`a case needs exactly ${CLUE_COUNT} clues`);
  const ordered = [...c.clues].sort((a, b) => a.index - b.index);
  ordered.forEach((cl, i) => {
    if (cl.index !== i) throw new Error('clue indexes must be 0..7 with no gaps');
    const n = clueBytes(cl.text).length;
    if (n < 1 || n > MAX_CLUE_BYTES) throw new Error(`clue ${i} must be 1 to ${MAX_CLUE_BYTES} bytes (is ${n})`);
  });
  const caseId16 = caseIdFromString(c.case_id);
  const culpritSalt = rng(32);
  const clueSalts = ordered.map(() => rng(32));
  return {
    publicPart: {
      caseId16,
      culpritCommit: culpritCommit(caseId16, c.culprit, culpritSalt),
      clueCommits: ordered.map((cl, i) => clueCommit(caseId16, i, clueSalts[i]!, cl.text)),
    },
    secrets: { culprit: c.culprit, culpritSalt, clueSalts, clueTexts: ordered.map((cl) => cl.text.normalize('NFC')) },
  };
}
