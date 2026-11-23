import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { createCaseServer } from './server';
import { parseFacts, renderMetadata, renderSvg } from './collectible';
import { Vault } from './vault';

const q = (s: string) => new URLSearchParams(s);
const GOOD = 'r=7&v=early&p=31&t=42&n=60&c=28.60';

describe('collectible facts', () => {
  it('parses the query the program writes', () => {
    expect(parseFacts(q(GOOD))).toEqual({ round: 7, variant: 'early', entryCents: 31, firstBuySecond: 42, shares: 60, profit: '28.60' });
    expect(parseFacts(q('r=0&v=close&p=99&t=239&n=1&c=-0.50'))?.profit).toBe('-0.50');
  });
  it('rejects anything that is not exactly that shape', () => {
    for (const bad of [
      'r=7&v=early&p=31&t=42&n=60',
      'r=7&v=legendary&p=31&t=42&n=60&c=1.00',
      'r=x&v=early&p=31&t=42&n=60&c=1.00',
      'r=7&v=early&p=31&t=42&n=60&c=1',
      'r=7&v=early&p=31&t=42&n=60&c=1.0',
      'r=7&v=early&p=-1&t=42&n=60&c=1.00',
      'r=99999999999999&v=early&p=31&t=42&n=60&c=1.00',
      'r=7&v=early&p=31&t=42&n=60&c=1.00%3Cscript%3E',
    ]) expect(parseFacts(q(bad)), bad).toBeNull();
  });
});

describe('rendering', () => {
  const f = parseFacts(q(GOOD))!;
  it('draws the facts and nothing else into the picture', () => {
    const svg = renderSvg(f);
    for (const want of ['Case file 7', 'EARLY READ', 'Entry 31 cents a share', 'First buy at 0:42', '60 shares held at close', '$28.60 profit']) expect(svg).toContain(want);
    expect(svg).toContain('▲');
    const loss = renderSvg(parseFacts(q('r=1&v=plain&p=50&t=100&n=2&c=-3.25'))!);
    expect(loss).toContain('▼');
    expect(loss).toContain('$3.25 loss');
  });
  it('cannot be made to carry markup: only digits, labels and a money string reach the SVG', () => {
    // Anything with markup fails parsing before rendering.
    expect(parseFacts(q('r=7&v=early&p=31&t=42&n=60&c=%22%3E%3Cscript%3Ealert(1)%3C%2Fscript%3E'))).toBeNull();
    expect(renderSvg(f)).not.toMatch(/<script|onload|javascript:/i);
  });
  it('metadata follows the Metaplex shape and points at the picture', () => {
    const m = renderMetadata(f, 'https://lineup.test', GOOD);
    expect(m.name).toBe('Case file 7: Early read');
    expect(m.image).toBe(`https://lineup.test/collectibles/image.svg?${GOOD}`);
    expect(m.attributes).toContainEqual({ trait_type: 'Variant', value: 'Early read' });
    expect(m.attributes).toContainEqual({ trait_type: 'Profit (USDC)', value: '28.60' });
  });
});

describe('collectible routes', () => {
  it('serve the JSON and the picture, and refuse a bad query', async () => {
    const server = createCaseServer({
      cards: new Map(),
      vault: new Vault('x', Buffer.alloc(32)),
      reader: { fetchCase: async () => null },
      publicBase: 'https://lineup.test',
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const json = await fetch(`${base}/collectibles?${GOOD}`);
    expect(json.status).toBe(200);
    expect(((await json.json()) as { image: string }).image).toBe(`https://lineup.test/collectibles/image.svg?${GOOD}`);
    const svg = await fetch(`${base}/collectibles/image.svg?${GOOD}`);
    expect(svg.headers.get('content-type')).toBe('image/svg+xml');
    expect(await svg.text()).toContain('EARLY READ');
    expect((await fetch(`${base}/collectibles?r=7`)).status).toBe(400);
    await new Promise((r) => server.close(r));
  });
});
