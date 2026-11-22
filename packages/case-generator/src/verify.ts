/**
 * The solver and the puzzle rules (docs/phase-02 section 2). A TypeScript twin of validate_case.py: a test
 * runs both on the same files and mutations and requires the same verdict.
 *
 * The solver reads ONLY the rules and the attribute table, never the `culprit` field, so a case whose answer
 * disagrees with its own clues is caught.
 */
import { DIFFICULTIES, KINDS, THEMES, type CaseFile } from './types';

export const MAX_CLUE_BYTES = 200;
const utf8 = (s: string) => Buffer.byteLength(s.normalize('NFC'), 'utf8');

export interface Row {
  index: number;
  kind: string;
  rule: { attr: string; equals: boolean } | null;
  fits: number[];
  remaining: number[];
}

export interface Solution {
  rows: Row[];
  /** Candidates left after each clue. */
  sizes: number[];
  /** Suspects consistent with every clue, derived from the rules alone. */
  survivors: number[];
  /** Index of the first clue after which exactly one suspect remains, or null. */
  isolatedAt: number | null;
}

/** Applies each clue's rule in order and records who is still possible. */
export function solve(c: CaseFile): Solution {
  const ids = c.suspects.map((s) => s.id).sort((a, b) => a - b);
  const byId = new Map(c.suspects.map((s) => [s.id, s]));
  let remaining = new Set(ids);
  const rows: Row[] = [];
  for (const clue of c.clues) {
    const fits = clue.rule
      ? ids.filter((id) => byId.get(id)!.attributes[clue.rule!.attr] === clue.rule!.equals)
      : ids;
    remaining = new Set(fits.filter((id) => remaining.has(id)));
    rows.push({ index: clue.index, kind: clue.kind, rule: clue.rule, fits, remaining: [...remaining] });
  }
  const sizes = rows.map((r) => r.remaining.length);
  const first = sizes.indexOf(1);
  return { rows, sizes, survivors: rows.at(-1)?.remaining ?? [], isolatedAt: first < 0 ? null : first };
}

export interface Verdict {
  ok: boolean;
  errors: string[];
  solution: Solution | null;
}

export function verifyCase(c: CaseFile): Verdict {
  const errs: string[] = [];
  const e = (m: string) => errs.push(m);

  if (c.schema_version !== 1) e('schema_version must be 1');
  if (!/^lineup-\d{3,6}$/.test(c.case_id ?? '')) e('case_id must look like lineup-001');
  if (!(THEMES as readonly string[]).includes(c.theme)) e('theme not allowed');
  if (!(DIFFICULTIES as readonly string[]).includes(c.difficulty)) e('difficulty not allowed');
  if (!Array.isArray(c.suspects) || !Array.isArray(c.clues) || !Number.isInteger(c.culprit)) {
    return { ok: false, errors: [...errs, 'suspects, clues and culprit are required'], solution: null };
  }

  const ids = c.suspects.map((s) => s.id);
  if (c.suspects.length !== 4) e('need exactly 4 suspects');
  if ([...ids].sort().join() !== '0,1,2,3') e('suspect ids must be 0,1,2,3');
  let keys: Set<string> | null = null;
  for (const s of c.suspects) {
    const a = s.attributes ?? {};
    if (!Object.keys(a).length || !Object.values(a).every((v) => typeof v === 'boolean')) {
      e(`suspect ${s.id}: attributes must be non-empty booleans`);
    }
    if (keys === null) keys = new Set(Object.keys(a));
    else if (Object.keys(a).length !== keys.size || !Object.keys(a).every((k) => keys!.has(k))) {
      e(`suspect ${s.id}: attribute keys differ from suspect 0`);
    }
    if ((s.name ?? '').length > 30 || (s.opening_statement ?? '').length > 280) e(`suspect ${s.id}: name or statement too long`);
  }
  const names = c.suspects.map((s) => s.name);
  if (new Set(names).size !== 4) e('suspect names must be unique');
  if (new Set(names.map((n) => n?.[0])).size !== 4) e('suspect names should start with different letters (readability)');
  if (!ids.includes(c.culprit)) e('culprit is not a suspect id');

  if (c.clues.length !== 8) e('need exactly 8 clues');
  if (c.clues.some((cl, i) => cl.index !== i)) e('clue indexes must be 0..7 in order');

  let contexts = 0;
  const used = new Set<string>();
  for (const cl of c.clues) {
    if (!(KINDS as readonly string[]).includes(cl.kind)) e(`clue ${cl.index}: bad kind`);
    const n = utf8(cl.text ?? '');
    if (n < 10 || n > MAX_CLUE_BYTES) e(`clue ${cl.index}: text must be 10..${MAX_CLUE_BYTES} UTF-8 bytes (is ${n})`);
    if (cl.rule === null) {
      contexts++;
      if (cl.kind !== 'context') e(`clue ${cl.index}: rule is null so kind must be 'context'`);
    } else {
      if (!keys || !keys.has(cl.rule.attr) || typeof cl.rule.equals !== 'boolean') {
        e(`clue ${cl.index}: rule refers to unknown attribute or non-boolean value`);
        continue;
      }
      used.add(cl.rule.attr);
      if (cl.kind === 'context') e(`clue ${cl.index}: kind 'context' requires rule null`);
    }
  }
  if (errs.some((m) => m.includes('unknown attribute'))) return { ok: false, errors: errs, solution: null };

  const sol = solve(c);
  sol.rows.forEach((r) => {
    if (!r.fits.includes(c.culprit)) e(`clue ${r.index}: culprit is not consistent with this clue`);
  });
  if (sol.survivors.length !== 1 || sol.survivors[0] !== c.culprit) {
    e(`final candidates [${sol.survivors}] != culprit ${c.culprit}`);
  }
  if (contexts > 2) e('at most 2 context clues');
  if (c.clues[0]?.rule !== null) e('clue 0 must be a context clue');
  if (sol.sizes.length === 8) {
    if (sol.sizes[1]! < 3) e(`only ${sol.sizes[1]} candidates after clue 1 (need >= 3)`);
    if (Math.min(...sol.sizes.slice(0, 5)) < 2) e('case is solved before clue 5 (need >= 2 candidates through clue 4)');
    if (sol.isolatedAt === null || sol.isolatedAt < 5 || sol.isolatedAt > 7) {
      e(`culprit must be isolated at clue 5, 6 or 7 (is ${sol.isolatedAt})`);
    }
  }
  // Extra rule (phase 11): the difficulty label must match where the culprit is isolated, so "easy" means clue 5.
  const expected = { easy: 5, medium: 6, hard: 7 }[c.difficulty];
  if (expected !== undefined && sol.isolatedAt !== null && sol.isolatedAt !== expected) {
    e(`difficulty ${c.difficulty} expects the culprit isolated at clue ${expected} (is ${sol.isolatedAt})`);
  }
  const unused = keys ? [...keys].filter((k) => !used.has(k)) : [];
  if (unused.length) e(`unused attributes (remove or use): ${unused.sort()}`);
  if ((c.solution?.clue_notes ?? []).length !== 8) e('solution.clue_notes needs 8 entries');

  return { ok: errs.length === 0, errors: errs, solution: sol };
}
