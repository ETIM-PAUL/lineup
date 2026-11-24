/**
 * The operator console's HTTP API. It listens on 127.0.0.1 only and every request needs the bearer token that
 * `pnpm operator` prints at start-up. Requests from a web page must also come from an allowed origin and a
 * loopback Host, so another site you have open cannot drive it.
 *
 *   GET  /status
 *   POST /seal
 *   POST /rounds            { startInSecs?, acceptOrphans? }
 *   POST /rounds/:id/keeper
 *   POST /bond/fund         { usdc }
 *   POST /pause             { paused }
 */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { hostOk, originOk, tokenOk } from './guards';
import { OperatorError, type OperatorService } from './service';

const MAX_BODY = 4_096;

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  let size = 0;
  const parts: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new OperatorError(413, 'Request too large.');
    parts.push(chunk as Buffer);
  }
  if (size === 0) return {};
  try {
    const v = JSON.parse(Buffer.concat(parts).toString('utf8'));
    if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    /* falls through */
  }
  throw new OperatorError(400, 'The body must be a JSON object.');
}

export function createOperatorServer(o: { service: OperatorService; token: string; port: number; allowedOrigins: string[] }): Server {
  const { service } = o;
  return createServer(async (req, res) => {
    const origin = req.headers.origin;
    const send = (status: number, body: unknown) => {
      res.writeHead(status, {
        'content-type': 'application/json',
        'cache-control': 'no-store',
        ...(origin && o.allowedOrigins.includes(origin)
          ? { 'access-control-allow-origin': origin, vary: 'Origin', 'access-control-allow-headers': 'authorization, content-type', 'access-control-allow-methods': 'GET, POST, OPTIONS' }
          : {}),
      });
      res.end(JSON.stringify(body));
    };
    try {
      if (!hostOk(req.headers.host, o.port)) return send(403, { error: 'Use http://127.0.0.1 or http://localhost.' });
      if (!originOk(origin, o.allowedOrigins)) return send(403, { error: 'This page is not allowed to use the operator console.' });
      if (req.method === 'OPTIONS') return send(204, {});
      if (!tokenOk(o.token, req.headers.authorization)) return send(401, { error: 'Missing or wrong operator token.' });

      const path = new URL(req.url ?? '/', 'http://x').pathname;
      if (req.method === 'GET' && path === '/status') return send(200, await service.status());
      if (req.method !== 'POST') return send(405, { error: 'Method not allowed.' });

      const body = await readJson(req);
      if (path === '/seal') return send(200, { results: await service.seal() });
      if (path === '/rounds') {
        const startInSecs = body.startInSecs === undefined ? undefined : Number(body.startInSecs);
        return send(200, await service.createRound(startInSecs, { acceptOrphans: body.acceptOrphans === true }));
      }
      const k = /^\/rounds\/(\d{1,9})\/keeper$/.exec(path);
      if (k) {
        await service.resumeKeeper(Number(k[1]));
        return send(200, { ok: true });
      }
      if (path === '/bond/fund') {
        await service.fundBond(Number(body.usdc));
        return send(200, { ok: true });
      }
      if (path === '/pause') {
        await service.setPaused(body.paused as boolean);
        return send(200, { ok: true });
      }
      return send(404, { error: 'Not found.' });
    } catch (e) {
      if (e instanceof OperatorError) return send(e.status, { error: e.message });
      return send(500, { error: (e as Error).message });
    }
  });
}
