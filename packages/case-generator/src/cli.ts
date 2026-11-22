/**
 *   pnpm cases verify                       solver + puzzle rules on every case file
 *   pnpm cases seed                         write the drafted briefs in src/briefs as case files
 *   pnpm cases build <brief.json>           expand a brief into cases/<id>.json (status solved if it passes)
 *   pnpm cases generate <id> [theme] [diff] ask the LLM for a case (needs ANTHROPIC_API_KEY)
 *   pnpm cases crosscheck <id>              LLM reads the clue texts cold; flags any that disagree with the rules
 *   pnpm cases approve <id> <reviewer>      mark a solved case approved by a human reviewer
 *   pnpm cases pool                         is the approved pool big and varied enough? exit 1 if not
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { allBriefs } from './briefs';
import { expandBrief, type Brief } from './brief';
import { crossCheck } from './crosscheck';
import { generateCase } from './generator';
import { anthropic, llmReader } from './llm';
import { approve, checkPool } from './pool';
import { THEMES, type CaseFile, type Difficulty, type Theme } from './types';
import { verifyCase } from './verify';

const DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'cases');
const file = (id: string) => join(DIR, `${id}.json`);
const load = (id: string) => JSON.parse(readFileSync(file(id), 'utf8')) as CaseFile;
const save = (c: CaseFile) => writeFileSync(file(c.case_id), JSON.stringify(c, null, 2) + '\n');
const all = () =>
  readdirSync(DIR)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(DIR, f), 'utf8')) as CaseFile);

async function main([cmd, a, b, c]: string[]) {
  switch (cmd) {
    case 'verify': {
      let bad = 0;
      for (const cs of all()) {
        const v = verifyCase(cs);
        console.log(`${v.ok ? 'PASS' : 'FAIL'}  ${cs.case_id}  ${cs.theme.padEnd(17)} ${cs.difficulty.padEnd(7)} [${v.solution?.sizes.join(' ')}]  ${cs.meta.status}`);
        for (const e of v.errors) console.log(`        - ${e}`);
        if (!v.ok) bad++;
      }
      process.exit(bad ? 1 : 0);
    }
    case 'build': {
      const cs = expandBrief(JSON.parse(readFileSync(resolve(a!), 'utf8')) as Brief);
      const v = verifyCase(cs);
      if (v.ok) cs.meta.status = 'solved';
      save(cs);
      console.log(`${cs.case_id}: ${v.ok ? 'solved' : 'draft'}`);
      for (const e of v.errors) console.log(` - ${e}`);
      process.exit(v.ok ? 0 : 1);
    }
    case 'seed': {
      // Writes the drafted briefs as case files, never overwriting an existing file (it may carry a review).
      for (const br of allBriefs) {
        if (existsSync(file(br.case_id))) continue;
        const cs = expandBrief(br);
        const v = verifyCase(cs);
        if (v.ok) cs.meta.status = 'solved';
        save(cs);
        console.log(`${cs.case_id}: ${v.ok ? 'solved' : 'draft'}`);
        for (const e of v.errors) console.log(` - ${e}`);
      }
      return;
    }
    case 'generate': {
      const existing = all();
      const g = await generateCase(anthropic(), {
        case_id: a!,
        theme: THEMES.includes(b as Theme) ? (b as Theme) : undefined,
        difficulty: c as Difficulty | undefined,
        existingTitles: existing.map((x) => x.title),
        avoidCulpritRoles: existing.map((x) => x.suspects[x.culprit]!.role),
      });
      if (!g.case) throw new Error(`no valid case after ${g.attempts} attempts: ${g.errors.join('; ')}`);
      save(g.case);
      console.log(`${g.case.case_id} "${g.case.title}" solved in ${g.attempts} attempt(s). Run crosscheck, then a human reviews it.`);
      return;
    }
    case 'crosscheck': {
      const d = await crossCheck(load(a!), llmReader(anthropic()));
      console.log(d.length ? d.map((x) => `clue ${x.clue}: author says [${x.authorFits}], reader says [${x.readerFits}]`).join('\n') : 'reader agrees with every rule');
      process.exit(d.length ? 1 : 0);
    }
    case 'approve': {
      save(approve(load(a!), b ?? ''));
      console.log(`${a} approved by ${b}`);
      return;
    }
    case 'pool': {
      const r = checkPool(all());
      console.log(JSON.stringify(r, null, 2));
      process.exit(r.problems.length ? 1 : 0);
    }
    default:
      console.log('commands: verify | build <brief> | generate <id> [theme] [difficulty] | crosscheck <id> | approve <id> <reviewer> | pool');
  }
}
main(process.argv.slice(2)).catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
