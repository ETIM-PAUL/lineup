/** The only network code in the package. Plain fetch, no SDK. Needs ANTHROPIC_API_KEY. */
import type { Reader } from './crosscheck';

export type Llm = (system: string, user: string) => Promise<string>;

export function anthropic(model = process.env.CASE_MODEL ?? 'claude-opus-5-5', apiKey = process.env.ANTHROPIC_API_KEY): Llm {
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY is not set');
  return async (system, user) => {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model, max_tokens: 4096, system, messages: [{ role: 'user', content: user }] }),
    });
    if (!r.ok) throw new Error(`Anthropic API ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const j = (await r.json()) as { content: { type: string; text?: string }[] };
    return j.content.filter((p) => p.type === 'text').map((p) => p.text).join('');
  };
}

/** A reader that asks the model who each clue fits, given only public information. */
export function llmReader(llm: Llm): Reader {
  return async (i) => {
    const text = await llm(
      'You solve murder-mystery logic puzzles. Use only the text given. Reply with JSON only: {"fits":[ids]}.',
      `Setting: ${i.setting}\nCrime: ${i.crime}\nSuspects:\n${i.suspects.map((s) => `${s.id}: ${s.name}, ${s.role}. "${s.opening_statement}"`).join('\n')}\n\nClues so far:\n${i.clues.map((c, k) => `${k}. ${c}`).join('\n')}\n\nWhich suspect ids is clue ${i.index} consistent with (not ruled out by it)? Every id not ruled out by this clue alone.`,
    );
    const m = /\{[\s\S]*\}/.exec(text);
    const fits = m ? (JSON.parse(m[0]) as { fits?: unknown }).fits : null;
    if (!Array.isArray(fits) || !fits.every((x) => Number.isInteger(x))) throw new Error(`unreadable reader reply: ${text.slice(0, 80)}`);
    return fits as number[];
  };
}
