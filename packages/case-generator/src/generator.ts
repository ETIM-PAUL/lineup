/**
 * Asks an LLM for a case in the brief format, expands it, runs the solver, and feeds the solver's complaints
 * back for a repair attempt. A case leaves here as `draft` or `solved`; only a human makes it `approved`.
 */
import { expandBrief, type Brief } from './brief';
import type { Llm } from './llm';
import { THEMES, type CaseFile, type Difficulty, type Theme } from './types';
import { verifyCase } from './verify';

export const SYSTEM = `You write murder-mystery logic puzzles for a game where each of 4 suspects is traded like a stock.
Reply with ONE JSON object and nothing else, in this "brief" format:
{ "case_id": "lineup-NNN", "title", "theme", "difficulty", "setting", "crime": {"summary","time","location"},
  "suspects": [4 x {"name","role","opening_statement","portrait_prompt"}], "culprit": 0-3,
  "clues": [8 items, see below], "explanation": "why the answer is right, 2-3 sentences" }
Clue items: {"kind":"context","text"} or {"kind":"testimony|physical|record|motive|timeline","text","attr":"snake_case_fact","clears":[suspect ids]}
 or {...,"fits":[suspect ids]}. "clears" lists who the fact CLEARS (the clue rules those suspects out). "fits" lists who it keeps.
Rules:
1. 8 clues. Clue 0 is context. At most 2 context clues. The culprit is never cleared and is always in "fits".
2. After clue 1 at least 3 suspects remain. Through clue 4 at least 2 remain. The culprit is the only one left after clue 5, 6 or 7.
3. Each clue's text is 10 to 200 UTF-8 bytes and STATES the fact it encodes, checkable from the text alone. Name the suspects it concerns.
4. Clear people with records, cameras and witnesses, never with "seems shady". Opening statements are flavour and never give the answer.
5. Suspect first names start with four different letters. No real people or brands. Nothing graphic.
6. Each rule clue uses its own unique "attr".`;

export interface GenerateRequest {
  case_id: string;
  theme?: Theme;
  difficulty?: Difficulty;
  /** Roles already used as culprits, so the pool stays varied. */
  avoidCulpritRoles?: string[];
  /** Titles already in the pool. */
  existingTitles?: string[];
}

export interface Generated {
  case: CaseFile | null;
  ok: boolean;
  attempts: number;
  errors: string[];
}

const extractJson = (s: string) => {
  const m = /\{[\s\S]*\}/.exec(s);
  if (!m) throw new Error('no JSON object in the reply');
  return JSON.parse(m[0]) as Brief;
};

export async function generateCase(llm: Llm, req: GenerateRequest, maxAttempts = 4): Promise<Generated> {
  const theme = req.theme ?? THEMES[Math.floor(Math.random() * THEMES.length)]!;
  const ask =
    `Write case ${req.case_id}. Theme: ${theme}. Difficulty: ${req.difficulty ?? 'medium'}.` +
    (req.avoidCulpritRoles?.length ? ` Do not make the culprit one of these roles: ${req.avoidCulpritRoles.join(', ')}.` : '') +
    (req.existingTitles?.length ? ` Avoid these existing titles: ${req.existingTitles.join('; ')}.` : '');
  let prompt = ask;
  let errors: string[] = [];
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const brief = extractJson(await llm(SYSTEM, prompt));
      brief.case_id = req.case_id;
      const c = expandBrief({ ...brief, theme, difficulty: req.difficulty ?? brief.difficulty });
      const v = verifyCase(c);
      if (v.ok) {
        c.meta.status = 'solved';
        return { case: c, ok: true, attempts: attempt, errors: [] };
      }
      errors = v.errors;
      prompt = `${ask}\nYour previous attempt failed these checks:\n- ${v.errors.join('\n- ')}\nFix them and return the whole brief again.`;
    } catch (e) {
      errors = [(e as Error).message];
      prompt = `${ask}\nYour previous reply could not be used: ${(e as Error).message}. Return one valid JSON brief.`;
    }
  }
  return { case: null, ok: false, attempts: maxAttempts, errors };
}
