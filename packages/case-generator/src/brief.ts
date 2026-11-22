/**
 * The compact format an author (or the LLM) writes. The attribute table, the rules and the per-clue notes are
 * DERIVED from it, so a clue's text, its rule and the table can never disagree by a typo.
 *
 * A rule clue says who it clears (`clears`: the fact is true of those suspects, the rule keeps everyone else)
 * or who it fits (`fits`: the fact is true of those suspects, the rule keeps them). Context clues fit everyone.
 */
import type { CaseFile, Difficulty, Kind, Theme } from './types';

export interface BriefSuspect {
  name: string;
  role: string;
  opening_statement: string;
  portrait_prompt: string;
}
export type BriefClue =
  | { kind: 'context'; text: string }
  | { kind: Exclude<Kind, 'context'>; text: string; attr: string; clears: number[] }
  | { kind: Exclude<Kind, 'context'>; text: string; attr: string; fits: number[] };

export interface Brief {
  case_id: string;
  title: string;
  theme: Theme;
  difficulty: Difficulty;
  setting: string;
  crime: { summary: string; time: string; location: string };
  suspects: BriefSuspect[];
  culprit: number;
  clues: BriefClue[];
  explanation: string;
  author?: string;
}

const first = (name: string) => name.split(' ').find((w) => !['Dr.', 'Mrs.', 'Mr.', 'Lady', 'Lord', 'Sir', 'Captain', 'Professor'].includes(w)) ?? name;

export function expandBrief(b: Brief): CaseFile {
  const attrs = b.clues.flatMap((c) => ('attr' in c ? [c.attr] : []));
  if (new Set(attrs).size !== attrs.length) throw new Error('each clue needs its own attribute name');
  const nm = (id: number) => first(b.suspects[id]?.name ?? `#${id}`);

  const suspects = b.suspects.map((s, id) => ({
    id,
    name: s.name,
    role: s.role,
    portrait_prompt: s.portrait_prompt,
    portrait: null,
    opening_statement: s.opening_statement,
    attributes: Object.fromEntries(
      attrs.map((a) => {
        const c = b.clues.find((x) => 'attr' in x && x.attr === a)!;
        const who = 'clears' in c ? c.clears : (c as { fits: number[] }).fits;
        return [a, who.includes(id)];
      }),
    ),
  }));

  let left = [0, 1, 2, 3];
  const notes: string[] = [];
  const clues = b.clues.map((c, index) => {
    if (!('attr' in c)) {
      notes.push('Scene setter. Fits everyone.');
      return { index, kind: 'context' as const, text: c.text, rule: null };
    }
    const clears = 'clears' in c;
    const fit = [0, 1, 2, 3].filter((id) => (clears ? !c.clears.includes(id) : (c as { fits: number[] }).fits.includes(id)));
    const out = left.filter((id) => !fit.includes(id));
    left = left.filter((id) => fit.includes(id));
    notes.push(
      `${out.length ? `Clears ${out.map(nm).join(' and ')}.` : 'Clears nobody new.'} ${left.length === 1 ? `Only ${nm(left[0]!)} remains.` : `Leaves ${left.map(nm).join(', ')}.`}`,
    );
    return { index, kind: c.kind, text: c.text, rule: { attr: c.attr, equals: !clears } };
  });

  return {
    schema_version: 1,
    case_id: b.case_id,
    title: b.title,
    theme: b.theme,
    difficulty: b.difficulty,
    setting: b.setting,
    crime: b.crime,
    suspects,
    clues,
    culprit: b.culprit,
    solution: { explanation: b.explanation, clue_notes: notes },
    meta: { author: b.author ?? 'llm', status: 'draft', reviewed_by: null, reviewed_hash: null },
  };
}
