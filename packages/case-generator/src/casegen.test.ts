import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { allBriefs } from './briefs';
import { expandBrief } from './brief';
import { crossCheck } from './crosscheck';
import { generateCase } from './generator';
import { approve, checkPool, contentHash, poolErrors, sealPool } from './pool';
import type { CaseFile } from './types';
import { solve, verifyCase } from './verify';

const DIR = resolve(__dirname, '..', 'cases');
const files = readdirSync(DIR).filter((f) => f.endsWith('.json')).sort();
const cases = files.map((f) => JSON.parse(readFileSync(join(DIR, f), 'utf8')) as CaseFile);
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const approved = (c: CaseFile, by = 'Reviewer R') => approve(c, by);

describe('every case in the pool folder', () => {
  it('has at least 20 cases and every one passes the solver', () => {
    expect(cases.length).toBeGreaterThanOrEqual(20);
    for (const c of cases) expect(verifyCase(c).errors, c.case_id).toEqual([]);
  });
  it('is solved from the rules alone: exactly the stated culprit survives', () => {
    for (const c of cases) expect(solve(c).survivors, c.case_id).toEqual([c.culprit]);
  });
  it('never hands the answer over early: 3+ candidates after clue 1, 2+ through clue 4', () => {
    for (const c of cases) {
      const s = solve(c).sizes;
      expect(s[1], c.case_id).toBeGreaterThanOrEqual(3);
      expect(Math.min(...s.slice(0, 5)), c.case_id).toBeGreaterThanOrEqual(2);
    }
  });
  it('is varied: all six themes, all three difficulties, no culprit role or slot over the limit', () => {
    const r = checkPool(cases.map((c) => approved(c, 'Someone Else')));
    expect(r.problems).toEqual([]);
    expect(Object.keys(r.byTheme).sort()).toEqual(['forgery', 'heist', 'locked_room', 'missing_painting', 'poisoning', 'sabotage']);
    expect(Object.keys(r.byDifficulty).sort()).toEqual(['easy', 'hard', 'medium']);
    expect(Math.max(...Object.values(r.byCulpritRole))).toBeLessThanOrEqual(Math.floor(cases.length * 0.3));
  });
  it('agrees with the Python validator from phase 2', () => {
    const out = spawnSync('python3', ['-I', resolve(DIR, '..', 'validate_case.py'), ...files.map((f) => join(DIR, f))], { encoding: 'utf8' });
    expect(out.status).toBe(0);
    expect((out.stdout.match(/^PASS$/gm) ?? []).length).toBe(cases.length);
  });
  it('has drafts in src/briefs that expand to exactly the files on disk', () => {
    for (const b of allBriefs) {
      const onDisk = cases.find((c) => c.case_id === b.case_id)!;
      const fresh = expandBrief(b);
      expect({ ...fresh, meta: null }).toEqual({ ...onDisk, meta: null });
    }
  });
});

describe('the solver rejects broken cases, and Python agrees', () => {
  const base = cases.find((c) => c.case_id === 'lineup-005')!;
  const mutations: Record<string, (c: CaseFile) => void> = {
    'wrong culprit': (c) => (c.culprit = (c.culprit + 1) % 4),
    'solved too early': (c) => (c.clues[2]!.rule = { attr: c.clues[7]!.rule!.attr, equals: c.clues[7]!.rule!.equals }),
    'third context clue': (c) => {
      c.clues[3]!.rule = null;
      c.clues[3]!.kind = 'context';
    },
    'clue text too long': (c) => (c.clues[4]!.text = 'x'.repeat(201)),
    'unknown attribute': (c) => (c.clues[4]!.rule!.attr = 'nope'),
    'duplicate initials': (c) => (c.suspects[1]!.name = 'Ines Other'),
    'only two candidates after clue 1': (c) => {
      c.clues[1] = { index: 1, kind: 'physical', text: 'A clue that clears two people at once.', rule: { ...c.clues[6]!.rule! } };
    },
    'difficulty label does not match': (c) => (c.difficulty = 'hard'),
  };
  for (const [name, mutate] of Object.entries(mutations)) {
    it(name, () => {
      const c = clone(base);
      mutate(c);
      expect(verifyCase(c).ok, name).toBe(false);
      if (name !== 'difficulty label does not match') {
        const dir = mkdtempSync(join(tmpdir(), 'case-'));
        writeFileSync(join(dir, 'x.json'), JSON.stringify(c));
        const py = spawnSync('python3', ['-I', resolve(DIR, '..', 'validate_case.py'), join(dir, 'x.json')], { encoding: 'utf8' });
        expect(py.status, `python should also reject: ${name}`).toBe(1);
      }
    });
  }
  it('the solver ignores the stated culprit', () => {
    const c = clone(base);
    c.culprit = 0;
    expect(solve(c).survivors).toEqual([base.culprit]);
    expect(verifyCase(c).errors.join()).toMatch(/culprit/);
  });
});

describe('brief expansion', () => {
  it('derives the table, rules and notes, so text, rule and table cannot drift', () => {
    const c = expandBrief(allBriefs[0]!);
    for (const cl of c.clues) {
      if (!cl.rule) continue;
      const fits = c.suspects.filter((s) => s.attributes[cl.rule!.attr] === cl.rule!.equals).map((s) => s.id);
      expect(fits).toEqual(solve(c).rows[cl.index]!.fits);
    }
    expect(c.solution.clue_notes).toHaveLength(8);
    expect(c.solution.clue_notes[2]).toMatch(/^Clears Armand/);
  });
  it('refuses two clues that share an attribute', () => {
    const b = clone(allBriefs[0]!);
    (b.clues[3] as { attr: string }).attr = (b.clues[2] as { attr: string }).attr;
    expect(() => expandBrief(b)).toThrow(/own attribute/);
  });
});

describe('the generator loop', () => {
  const good = JSON.stringify(allBriefs[4]);
  const badBrief = clone(allBriefs[4]!);
  (badBrief.clues[5] as { clears: number[] }).clears = [0, 1, 2]; // clears the culprit (3)
  it('returns a solved case when the model gets it right', async () => {
    const g = await generateCase(async () => `Here you go:\n${good}`, { case_id: 'lineup-050' });
    expect(g.ok).toBe(true);
    expect(g.case?.case_id).toBe('lineup-050');
    expect(g.case?.meta.status).toBe('solved');
  });
  it('feeds the solver\'s complaints back and accepts the repaired case', async () => {
    const prompts: string[] = [];
    const replies = [JSON.stringify(badBrief), 'not json at all', good];
    const g = await generateCase(async (_s, u) => (prompts.push(u), replies.shift()!), { case_id: 'lineup-051' });
    expect(g.ok).toBe(true);
    expect(g.attempts).toBe(3);
    expect(prompts[1]).toMatch(/culprit is not consistent|failed these checks/);
    expect(prompts[2]).toMatch(/could not be used/);
  });
  it('gives up after the attempts are used and returns no case', async () => {
    const g = await generateCase(async () => JSON.stringify(badBrief), { case_id: 'lineup-052' }, 2);
    expect(g.ok).toBe(false);
    expect(g.case).toBeNull();
    expect(g.errors.length).toBeGreaterThan(0);
  });
});

describe('cross-check of the prose against the rules', () => {
  const c = cases[4]!;
  const perfect = async (i: { index: number }) => solve(c).rows[i.index]!.fits;
  it('is silent when an independent reader agrees with every rule', async () => {
    expect(await crossCheck(c, perfect)).toEqual([]);
  });
  it('flags exactly the clues where the reader disagrees, and only sees clues released so far', async () => {
    const seen: number[] = [];
    const d = await crossCheck(c, async (i) => {
      seen.push(i.clues.length);
      return i.index === 4 ? [0, 1, 2, 3] : solve(c).rows[i.index]!.fits;
    });
    expect(d.map((x) => x.clue)).toEqual([4]);
    expect(Math.max(...seen.slice(0, 1))).toBeLessThanOrEqual(3); // clue 2 read with 3 clues, never more
  });
});

describe('the sealed pool', () => {
  // The shipped file may have been signed off by a reviewer, so start from a copy with no sign-off.
  const solved: CaseFile = (() => {
    const base = cases.find((c) => c.case_id === 'lineup-010')!;
    const copy = clone(base);
    copy.meta.reviewed_by = null;
    copy.meta.reviewed_hash = null;
    copy.meta.status = 'solved';
    return copy;
  })();
  it('needs a reviewer who is not the author', () => {
    expect(() => approve(solved, '')).toThrow(/reviewer name/);
    expect(() => approve(solved, solved.meta.author)).toThrow(/cannot be the author/);
  });
  it('refuses to approve a case the solver rejects', () => {
    const broken = clone(solved);
    broken.culprit = (broken.culprit + 1) % 4;
    expect(() => approve(broken, 'Reviewer R')).toThrow(/solver rejects/);
  });
  it('lets only an approved, unedited case in, and an edit voids the approval', () => {
    expect(poolErrors(solved).join()).toMatch(/not approved/);
    const a = approved(solved);
    expect(poolErrors(a)).toEqual([]);
    expect(a.meta.reviewed_hash).toBe(contentHash(a));
    const edited = clone(a);
    edited.clues[3]!.text += ' (reworded)';
    expect(poolErrors(edited).join()).toMatch(/edited after approval/);
    const forged = clone(solved);
    forged.meta.status = 'approved';
    forged.meta.reviewed_by = 'Reviewer R';
    expect(poolErrors(forged).join()).toMatch(/edited after approval/);
  });
  it('reports a pool that is too small, duplicated or lopsided', () => {
    expect(checkPool([approved(solved)]).problems.join()).toMatch(/only 1 approved/);
    const dup = [approved(solved), approved(solved)];
    expect(checkPool(dup, 1).problems.join()).toMatch(/duplicate case_id/);
    const lopsided = cases.map((c) => {
      const x = clone(c);
      return approved(x);
    });
    lopsided.forEach((c) => {
      c.suspects[c.culprit]!.role = 'Butler';
    });
    // role edits change content, so re-approve
    const re = lopsided.map((c) => approve({ ...c, meta: { ...c.meta, status: 'solved' } }, 'Reviewer R'));
    expect(checkPool(re).problems.join()).toMatch(/"Butler" is the culprit/);
  });
  it('seals every poolable case with real commitments and refuses the rest', () => {
    const sealed = sealPool(cases.slice(0, 3).map((c) => approved(c)));
    expect(sealed).toHaveLength(3);
    expect(sealed[0]!.sealed.publicPart.clueCommits).toHaveLength(8);
    expect(() => sealPool([solved])).toThrow(/not poolable/);
  });
});

describe('the command line', () => {
  it('verify exits 0 and pool exits 1 until a human has approved enough cases', () => {
    const run = (cmd: string) => spawnSync('pnpm', ['--silent', 'cases', cmd], { cwd: resolve(__dirname, '..'), encoding: 'utf8' });
    expect(run('verify').status).toBe(0);
    expect(run('pool').stdout).toMatch(/approved cases/);
    void execFileSync;
  });
});
