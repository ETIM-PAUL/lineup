/**
 * Second opinion on the prose. The author's rule says who a clue fits; an independent reader (an LLM in
 * production) sees ONLY the public card and the clue text and says who it thinks the clue fits. Any
 * difference means the text does not say what the rule says, and the case goes to the reviewer flagged.
 */
import { solve } from './verify';
import type { CaseFile } from './types';

export interface ReaderInput {
  setting: string;
  crime: string;
  suspects: { id: number; name: string; role: string; opening_statement: string }[];
  /** The clues released so far, in order, including the one to read. */
  clues: string[];
  /** The index of the clue to read. */
  index: number;
}
/** Returns the ids of the suspects the clue at `index` is consistent with. */
export type Reader = (input: ReaderInput) => Promise<number[]>;

export interface Discrepancy {
  clue: number;
  authorFits: number[];
  readerFits: number[];
}

export async function crossCheck(c: CaseFile, read: Reader): Promise<Discrepancy[]> {
  const sol = solve(c);
  const out: Discrepancy[] = [];
  for (const row of sol.rows) {
    if (row.rule === null) continue; // context clues fit everyone by definition
    const readerFits = [...(await read({
      setting: c.setting,
      crime: c.crime.summary,
      suspects: c.suspects.map(({ id, name, role, opening_statement }) => ({ id, name, role, opening_statement })),
      clues: c.clues.slice(0, row.index + 1).map((x) => x.text),
      index: row.index,
    }))].sort((a, b) => a - b);
    if (readerFits.join() !== row.fits.join()) out.push({ clue: row.index, authorFits: row.fits, readerFits });
  }
  return out;
}
