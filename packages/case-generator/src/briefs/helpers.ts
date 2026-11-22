import type { Brief, BriefClue, BriefSuspect } from '../brief';
import type { Kind } from '../types';

type K = Exclude<Kind, 'context'>;
export const S = (name: string, role: string, opening_statement: string): BriefSuspect => ({
  name,
  role,
  opening_statement,
  portrait_prompt: `Noir portrait, ${role.toLowerCase()}, ${name}, moody lighting, painterly`,
});
export const ctx = (text: string): BriefClue => ({ kind: 'context', text });
/** The fact is true of `ids`; the clue rules them OUT. */
export const clr = (kind: K, attr: string, ids: number[], text: string): BriefClue => ({ kind, attr, clears: ids, text });
/** The fact is true of `ids`; the clue keeps only them. */
export const fit = (kind: K, attr: string, ids: number[], text: string): BriefClue => ({ kind, attr, fits: ids, text });
export type Partial8 = Omit<Brief, 'author'>;
export const brief = (b: Partial8): Brief => ({ ...b, author: 'claude (drafted)' });
