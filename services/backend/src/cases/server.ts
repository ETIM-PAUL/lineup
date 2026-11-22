/**
 * The public face of the case service (no framework, plain node:http).
 *
 *   GET /health
 *   GET /cases/:id          public card: story, suspect cards, and the nine commitments. No clue text.
 *   GET /cases/:id/reveal   the reveal bundle, only once the case is Revealed on chain, and only if it verifies
 *
 * Clue text is NOT served here. It appears on chain, in the Market, as each clue is released.
 */
import { createServer, type Server } from 'node:http';
import type { CaseFile } from '@lineup/case-generator';
import { caseIdFromString } from '@lineup/shared/commit';
import { buildBundle, verifyBundle } from './bundle';
import type { CaseAdmin } from './sealing';
import type { Vault } from './vault';

/** Only the fields phase 2 marks public when a round is scheduled. Built by whitelist, never by deleting fields. */
export function publicCard(c: CaseFile) {
  return {
    case_id: c.case_id,
    title: c.title,
    theme: c.theme,
    difficulty: c.difficulty,
    setting: c.setting,
    crime: { ...c.crime },
    suspects: c.suspects.map((s) => ({ id: s.id, name: s.name, role: s.role, portrait: s.portrait, opening_statement: s.opening_statement })),
  };
}

export interface ServerDeps {
  cards: Map<string, ReturnType<typeof publicCard>>;
  vault: Vault;
  reader: Pick<CaseAdmin, 'fetchCase'>;
}

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

export function createCaseServer(d: ServerDeps): Server {
  return createServer(async (req, res) => {
    const send = (code: number, body: unknown) => {
      res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(body));
    };
    try {
      if (req.method !== 'GET') return send(405, { error: 'method not allowed' });
      const path = new URL(req.url ?? '/', 'http://x').pathname;
      if (path === '/health') return send(200, { ok: true });
      const m = /^\/cases\/(lineup-\d{3,6})(\/reveal)?$/.exec(path);
      if (!m) return send(404, { error: 'not found' });
      const card = d.cards.get(m[1]!);
      if (!card) return send(404, { error: 'unknown case' });
      const onchain = await d.reader.fetchCase(caseIdFromString(card.case_id));
      if (!onchain) return send(404, { error: 'case is not sealed yet' });
      if (!m[2]) {
        return send(200, { ...card, status: onchain.status, commitments: { culprit: hex(onchain.culpritCommit), clues: onchain.clueCommits.map(hex) } });
      }
      if (onchain.status !== 'revealed') return send(403, { error: 'the answer is published after the reveal' });
      const bundle = buildBundle(d.vault, card.case_id);
      const problems = verifyBundle(bundle, onchain);
      // Never serve a bundle that does not match the chain: that would publish a wrong "solution".
      if (problems.length) return send(500, { error: 'bundle does not match the onchain commitments', problems });
      return send(200, bundle);
    } catch (e) {
      return send(500, { error: (e as Error).message });
    }
  });
}
