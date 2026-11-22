/**
 * Seals an approved case: hashes it, keeps the secrets in the vault, and calls `create_case`.
 *
 * Order matters. The vault is written BEFORE the transaction, so a case can never exist on chain without its
 * secrets being safe. A retry after a crash re-derives the same commitments from the vault (it never makes new
 * salts), so sealing is idempotent, and the account is read back and compared with the local hashes.
 */
import { poolErrors, type CaseFile } from '@lineup/case-generator';
import { caseIdFromString, clueCommit, culpritCommit, sealCase } from '@lineup/shared/commit';
import type { Vault } from './vault';

export interface OnchainCase {
  culpritCommit: Uint8Array;
  clueCommits: Uint8Array[];
  status: 'available' | 'assigned' | 'revealed';
}
export interface CaseAdmin {
  fetchCase(caseId16: Uint8Array): Promise<OnchainCase | null>;
  createCase(caseId16: Uint8Array, culpritCommit: Uint8Array, clueCommits: Uint8Array[]): Promise<void>;
}

const eq = (a: Uint8Array, b: Uint8Array) => Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0;

export type SealResult = 'created' | 'already-sealed';

export async function sealApprovedCase(c: CaseFile, d: { vault: Vault; admin: CaseAdmin }): Promise<SealResult> {
  const errs = poolErrors(c);
  if (errs.length) throw new Error(`${c.case_id} cannot be sealed: ${errs[0]}`);
  const id16 = caseIdFromString(c.case_id);

  if (!d.vault.has(c.case_id)) {
    const sealed = sealCase({ case_id: c.case_id, culprit: c.culprit, clues: c.clues });
    d.vault.put(c.case_id, {
      culprit: sealed.secrets.culprit,
      culpritSalt: sealed.secrets.culpritSalt,
      clues: sealed.secrets.clueTexts.map((text, i) => ({ text, salt: sealed.secrets.clueSalts[i]! })),
      solution: { explanation: c.solution.explanation, clueNotes: c.solution.clue_notes, attributes: c.suspects.map((s) => ({ id: s.id, attributes: s.attributes })) },
    });
  }
  // The commitments always come from the vault, so a retry reproduces the first attempt exactly.
  const { culprit, salt } = d.vault.culprit(c.case_id);
  const wantCulprit = culpritCommit(id16, culprit, salt);
  const wantClues = Array.from({ length: 8 }, (_, i) => {
    const s = d.vault.clue(c.case_id, i);
    return clueCommit(id16, i, s.salt, s.text);
  });
  if (culprit !== c.culprit) throw new Error(`${c.case_id}: vault culprit differs from the case file`);

  const existing = await d.admin.fetchCase(id16);
  let created = false;
  if (!existing) {
    await d.admin.createCase(id16, wantCulprit, wantClues);
    created = true;
  }
  const onchain = existing ?? (await d.admin.fetchCase(id16));
  if (!onchain) throw new Error(`${c.case_id}: create_case did not produce an account`);
  if (!eq(onchain.culpritCommit, wantCulprit) || onchain.clueCommits.some((h, i) => !eq(h, wantClues[i]!))) {
    throw new Error(`${c.case_id}: the onchain commitments differ from the vault's. Do not reuse this case id.`);
  }
  return created ? 'created' : 'already-sealed';
}
