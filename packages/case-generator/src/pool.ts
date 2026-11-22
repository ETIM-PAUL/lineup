/**
 * The sealed pool: which cases may be played. A case enters only if the solver passes AND a named human
 * approved exactly this content. Approval records a hash of the content, so any later edit voids it.
 */
import { createHash } from 'node:crypto';
import { sealCase, type SealedCase } from '@lineup/shared/commit';
import type { CaseFile } from './types';
import { solve, verifyCase } from './verify';

/** Hash of everything a reviewer reads. `meta` is excluded so approving does not change it. */
export function contentHash(c: CaseFile): string {
  const { meta: _meta, ...rest } = c;
  return createHash('sha256').update(JSON.stringify(rest)).digest('hex');
}

export function approve(c: CaseFile, reviewer: string): CaseFile {
  if (!reviewer.trim()) throw new Error('a reviewer name is required');
  if (c.meta.author.trim().toLowerCase() === reviewer.trim().toLowerCase()) throw new Error('the reviewer cannot be the author');
  const v = verifyCase(c);
  if (!v.ok) throw new Error(`cannot approve a case the solver rejects: ${v.errors[0]}`);
  return { ...c, meta: { ...c.meta, status: 'approved', reviewed_by: reviewer.trim(), reviewed_hash: contentHash(c) } };
}

/** Why a case is not poolable, or an empty list. */
export function poolErrors(c: CaseFile): string[] {
  const errs: string[] = [];
  const v = verifyCase(c);
  if (!v.ok) errs.push(...v.errors.map((e) => `solver: ${e}`));
  if (c.meta.status !== 'approved') errs.push(`status is ${c.meta.status}, not approved`);
  if (!c.meta.reviewed_by) errs.push('no reviewer recorded');
  if (c.meta.reviewed_hash !== contentHash(c)) errs.push('edited after approval (content hash differs)');
  return errs;
}

export interface PoolReport {
  approved: number;
  rejected: { case_id: string; reasons: string[] }[];
  problems: string[];
  byTheme: Record<string, number>;
  byDifficulty: Record<string, number>;
  byCulpritRole: Record<string, number>;
  isolation: Record<number, number>;
}

/** Checks the pool as a whole: size, uniqueness and variety (phase 2: no role is the culprit in over 30%). */
export function checkPool(cases: CaseFile[], minSize = 20): PoolReport {
  const rejected: PoolReport['rejected'] = [];
  const ok: CaseFile[] = [];
  for (const c of cases) {
    const reasons = poolErrors(c);
    if (reasons.length) rejected.push({ case_id: c.case_id, reasons });
    else ok.push(c);
  }
  const count = <T extends string | number>(xs: T[]) => xs.reduce<Record<string, number>>((m, x) => ((m[String(x)] = (m[String(x)] ?? 0) + 1), m), {});
  const roles = ok.map((c) => c.suspects[c.culprit]!.role);
  const problems: string[] = [];
  if (ok.length < minSize) problems.push(`only ${ok.length} approved cases, need at least ${minSize}`);
  for (const [k, n] of [
    ['case_id', ok.map((c) => c.case_id)],
    ['title', ok.map((c) => c.title.toLowerCase())],
  ] as const) {
    const dup = Object.entries(count(n)).filter(([, v]) => v > 1);
    if (dup.length) problems.push(`duplicate ${k}: ${dup.map(([x]) => x).join(', ')}`);
  }
  const clueTexts = count(ok.flatMap((c) => c.clues.map((x) => x.text.toLowerCase())));
  const dupClue = Object.entries(clueTexts).filter(([, v]) => v > 1);
  if (dupClue.length) problems.push(`${dupClue.length} clue text(s) appear in more than one case`);
  const roleCounts = count(roles);
  for (const [role, n] of Object.entries(roleCounts)) {
    if (ok.length >= 10 && n / ok.length > 0.3) problems.push(`"${role}" is the culprit in ${n} of ${ok.length} cases (over 30%)`);
  }
  const culpritIds = count(ok.map((c) => c.culprit));
  for (const [id, n] of Object.entries(culpritIds)) {
    if (ok.length >= 10 && n / ok.length > 0.4) problems.push(`suspect slot ${id} is the culprit in ${n} of ${ok.length} cases (over 40%), the VRF shuffle cannot hide that`);
  }
  return {
    approved: ok.length,
    rejected,
    problems,
    byTheme: count(ok.map((c) => c.theme)),
    byDifficulty: count(ok.map((c) => c.difficulty)),
    byCulpritRole: roleCounts,
    isolation: Object.fromEntries(Object.entries(count(ok.map((c) => solve(c).isolatedAt ?? -1))).map(([k, v]) => [Number(k), v])),
  };
}

/** Seals every poolable case. Phase 12 calls `create_case` with `publicPart` and stores `secrets` encrypted. */
export function sealPool(cases: CaseFile[]): { case_id: string; sealed: SealedCase }[] {
  return cases.map((c) => {
    const errs = poolErrors(c);
    if (errs.length) throw new Error(`${c.case_id} is not poolable: ${errs[0]}`);
    return { case_id: c.case_id, sealed: sealCase({ case_id: c.case_id, culprit: c.culprit, clues: c.clues }) };
  });
}
