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
import type { GameIndex } from '../indexer/index-state';
import { classify, type RoundInfo } from '../indexer/solana';
import { parseFacts, renderMetadata, renderSvg } from './collectible';
import type { CaseAdmin } from './sealing';
import type { Vault } from './vault';
import { cached, RateLimiter } from './ratelimit';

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
  /** Handles POST /faucet bodies. Omit to serve no faucet (mainnet). */
  faucet?: (body: unknown, ip?: string) => Promise<{ status: number; body: unknown }>;
  /** CORS origin for the web app, or '*'. Omit for same-origin only. */
  allowOrigin?: string;
  /** Public base URL of this service, used in collectible metadata. */
  publicBase?: string;
  /** Leaderboards and profiles. Omit to serve none. */
  index?: GameIndex;
  /** Lists rounds for the lobby. */
  rounds?: () => Promise<RoundInfo[]>;
  /** Unix seconds; injectable so daily boundaries can be tested. */
  now?: () => number;
  /** For /index/status: how far behind the indexer is. */
  indexStatus?: () => { last: string | null; lastPollAt: number | null };
  /** Requests one address may make per minute (default 120). */
  maxPerMinute?: number;
  /** Trust X-Forwarded-For for the caller's address. Only turn this on behind a proxy you control. */
  trustProxy?: boolean;
}

const usdc = (micro: bigint) => {
  const neg = micro < 0n;
  const v = neg ? -micro : micro;
  const cents = (v + 5_000n) / 10_000n;
  return `${neg ? '-' : ''}${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`;
};

const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

export function createCaseServer(d: ServerDeps): Server {
  const limiter = new RateLimiter(d.maxPerMinute ?? 120, 60_000);
  // The lobby list scans program accounts, so it is shared between callers for a few seconds.
  const rounds = d.rounds ? cached(d.rounds, 5_000) : undefined;
  const callerIp = (req: import('node:http').IncomingMessage) => {
    const fwd = d.trustProxy ? String(req.headers['x-forwarded-for'] ?? '').split(',').pop()?.trim() : '';
    return fwd || req.socket.remoteAddress || 'unknown';
  };
  return createServer(async (req, res) => {
    const cors: Record<string, string> = d.allowOrigin
      ? { 'access-control-allow-origin': d.allowOrigin, 'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type' }
      : {};
    const send = (code: number, body: unknown) => {
      res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store', ...cors });
      res.end(JSON.stringify(body));
    };
    try {
      const url = new URL(req.url ?? '/', 'http://x');
      const path = url.pathname;
      if (req.method === 'OPTIONS') {
        res.writeHead(204, cors);
        return res.end();
      }
      const ip = callerIp(req);
      if (!limiter.allow(ip, Date.now())) {
        res.setHeader('retry-after', '60');
        return send(429, { error: 'Too many requests. Wait a minute and try again.' });
      }
      if (req.method === 'POST' && path === '/faucet' && d.faucet) {
        let raw = '';
        for await (const chunk of req) {
          raw += chunk;
          if (raw.length > 2_000) return send(413, { error: 'request too large' });
        }
        let parsed: unknown = null;
        try {
          parsed = JSON.parse(raw);
        } catch {
          return send(400, { error: 'send JSON like {"wallet": "..."}' });
        }
        const r = await d.faucet(parsed, ip);
        return send(r.status, r.body);
      }
      if (req.method !== 'GET') return send(405, { error: 'method not allowed' });
      if (path === '/health') return send(200, { ok: true });
      if (path === '/collectibles' || path === '/collectibles/image.svg') {
        const facts = parseFacts(url.searchParams);
        if (!facts) return send(400, { error: 'not a case file' });
        if (path === '/collectibles') {
          const host = req.headers.host ?? 'localhost';
          return send(200, renderMetadata(facts, d.publicBase ?? `http://${host}`, url.searchParams.toString()));
        }
        res.writeHead(200, { 'content-type': 'image/svg+xml', 'cache-control': 'public, max-age=31536000, immutable', ...cors });
        return res.end(renderSvg(facts));
      }
      if (d.index && path === '/leaderboard') {
        const period = url.searchParams.get('period') === 'daily' ? 'daily' : 'all';
        const limit = Math.min(Math.max(Number(url.searchParams.get('limit') ?? 50) || 50, 1), 200);
        const now = (d.now ?? (() => Math.floor(Date.now() / 1000)))();
        const rows = d.index.leaderboard(period, now, limit).map((r) => ({ ...r, profit: usdc(r.profit) }));
        return send(200, { period, updatedAt: now, rows });
      }
      const prof = /^\/profile\/([1-9A-HJ-NP-Za-km-z]{32,44})$/.exec(path);
      if (d.index && prof) {
        const now = (d.now ?? (() => Math.floor(Date.now() / 1000)))();
        const p = d.index.profile(prof[1]!, now);
        if (!p) return send(404, { error: 'no activity for this wallet yet' });
        return send(200, { ...p, profit: usdc(p.profit), recent: p.recent.map((r) => ({ round: r.round, solved: r.solved, deposit: usdc(r.deposit), payout: usdc(r.payout), profit: usdc(r.payout - r.deposit), at: r.at })) });
      }
      if (rounds && path === '/rounds') {
        const now = (d.now ?? (() => Math.floor(Date.now() / 1000)))();
        const list = await rounds();
        return send(200, { now, rounds: list.map((r) => ({ ...r, status: classify(r.state, r.startTs, r.endTs, now), winner: r.winner ?? (d.index?.winnerOf(r.round) ?? null) })) });
      }
      if (d.indexStatus && path === '/index/status') {
        const s = d.indexStatus();
        return send(200, { ...s, players: d.index?.size() ?? 0 });
      }
      const byHash = /^\/cases\/by-hash\/([0-9a-f]{32})$/.exec(path);
      if (byHash) {
        const card = [...d.cards.values()].find((c) => Buffer.from(caseIdFromString(c.case_id)).toString('hex') === byHash[1]);
        return card ? send(200, card) : send(404, { error: 'unknown case' });
      }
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
