import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  caseIdFromString,
  clueCommit,
  culpritCommit,
  sealCase,
  verifyClue,
  verifyCulprit,
} from './commit';

const root = resolve(__dirname, '../../..');
const vectors = JSON.parse(readFileSync(resolve(root, 'packages/shared/test-vectors/commit.json'), 'utf8'));
const hex = (s: string) => Buffer.from(s, 'hex');

describe('commit-reveal (TypeScript sealer)', () => {
  it('matches the Python reference vectors (the Rust program is tested against the same file)', () => {
    const id = caseIdFromString(vectors.case_id_str);
    expect(id.toString('hex')).toBe(vectors.case_id_hex);
    const c = vectors.culprit;
    expect(culpritCommit(id, c.culprit_id, hex(c.salt_hex)).toString('hex')).toBe(c.commit_hex);
    for (const cl of vectors.clues) {
      expect(clueCommit(id, cl.index, hex(cl.salt_hex), cl.text).toString('hex')).toBe(cl.commit_hex);
    }
  });

  it('rejects a wrong culprit, a wrong salt and an edited clue', () => {
    const id = caseIdFromString(vectors.case_id_str);
    const c = vectors.culprit;
    const commit = hex(c.commit_hex);
    expect(verifyCulprit(commit, id, 2, hex(c.salt_hex))).toBe(true);
    for (const wrong of [0, 1, 3]) expect(verifyCulprit(commit, id, wrong, hex(c.salt_hex))).toBe(false);
    const flipped = hex(c.salt_hex);
    flipped[0] = flipped[0]! ^ 1;
    expect(verifyCulprit(commit, id, 2, flipped)).toBe(false);

    const cl = vectors.clues[0];
    const clueHash = hex(cl.commit_hex);
    expect(verifyClue(clueHash, id, 0, hex(cl.salt_hex), cl.text)).toBe(true);
    for (const edit of [`${cl.text} `, cl.text.slice(0, -1), cl.text.toUpperCase()]) {
      expect(verifyClue(clueHash, id, 0, hex(cl.salt_hex), edit)).toBe(false);
    }
  });

  it('hashes NFC text, so a decomposed accent seals the same as the composed one', () => {
    const id = caseIdFromString('lineup-001');
    const salt = Buffer.alloc(32, 7);
    const composed = 'café';
    const decomposed = 'café';
    expect(composed).not.toBe(decomposed);
    expect(clueCommit(id, 0, salt, decomposed).equals(clueCommit(id, 0, salt, composed))).toBe(true);
  });

  it('seals a real case file: nine distinct hashes, fresh salts each time, no plaintext in the public part', () => {
    const file = JSON.parse(readFileSync(resolve(root, 'packages/case-generator/cases/lineup-001.json'), 'utf8'));
    const a = sealCase(file);
    const b = sealCase(file);
    const all = [a.publicPart.culpritCommit, ...a.publicPart.clueCommits].map((h) => h.toString('hex'));
    expect(new Set(all).size).toBe(9);
    expect(a.publicPart.culpritCommit.equals(b.publicPart.culpritCommit)).toBe(false); // new salts
    const publicJson = JSON.stringify(a.publicPart);
    for (const cl of file.clues) expect(publicJson.includes(cl.text)).toBe(false);

    // Round trip: every secret verifies against its public hash.
    expect(verifyCulprit(a.publicPart.culpritCommit, a.publicPart.caseId16, a.secrets.culprit, a.secrets.culpritSalt)).toBe(true);
    a.secrets.clueTexts.forEach((t, i) => {
      expect(verifyClue(a.publicPart.clueCommits[i]!, a.publicPart.caseId16, i, a.secrets.clueSalts[i]!, t)).toBe(true);
    });
  });

  it('refuses malformed cases', () => {
    const ok = { case_id: 'lineup-009', culprit: 1, clues: Array.from({ length: 8 }, (_, i) => ({ index: i, text: `clue ${i}` })) };
    expect(() => sealCase({ ...ok, clues: ok.clues.slice(0, 7) })).toThrow(/exactly 8/);
    expect(() => sealCase({ ...ok, culprit: 4 })).toThrow(/0 to 3/);
    expect(() => sealCase({ ...ok, clues: ok.clues.map((c, i) => (i === 3 ? { ...c, text: 'x'.repeat(201) } : c)) })).toThrow(/1 to 200 bytes/);
    expect(() => sealCase({ ...ok, clues: ok.clues.map((c, i) => (i === 3 ? { ...c, text: '' } : c)) })).toThrow(/1 to 200 bytes/);
    expect(() => sealCase({ ...ok, clues: ok.clues.map((c, i) => ({ ...c, index: i === 7 ? 9 : i })) })).toThrow(/no gaps/);
  });
});
