/**
 * Metadata and picture for a case-file collectible. Stateless: everything comes from the query string the program wrote
 * into the asset's URI (`?r=<round>&v=<variant>&p=<entry cents>&t=<first buy second>&n=<shares>&c=<profit>`), so the
 * service reads nothing from the chain. The same facts are also stored as Attributes on the asset, which is what
 * marketplaces and wallets show; this only draws the picture.
 *
 * The values end up inside an SVG, so every one is parsed into a strict shape first. Nothing is ever copied through as text.
 */
export type VariantCode = 'plain' | 'early' | 'close';

export interface CollectibleFacts {
  round: number;
  variant: VariantCode;
  entryCents: number;
  firstBuySecond: number;
  shares: number;
  /** Profit in USDC with 2 decimals, as the program formatted it, for example "28.60" or "-0.50". */
  profit: string;
}

const LABEL: Record<VariantCode, string> = { plain: 'Plain file', early: 'Early read', close: 'Close call' };
const INK: Record<VariantCode, string> = { plain: '#6b6247', early: '#9a5b00', close: '#7a2e24' };

const int = (v: string | null, max: number): number | null => {
  if (v === null || !/^\d{1,12}$/.test(v)) return null;
  const n = Number(v);
  return n <= max ? n : null;
};

/** Returns null for anything that is not a well-formed query. */
export function parseFacts(q: URLSearchParams): CollectibleFacts | null {
  const round = int(q.get('r'), 1e12);
  const entryCents = int(q.get('p'), 1_000_000);
  const firstBuySecond = int(q.get('t'), 100_000);
  const shares = int(q.get('n'), 1e9);
  const variant = q.get('v');
  const profit = q.get('c');
  if (round === null || entryCents === null || firstBuySecond === null || shares === null) return null;
  if (variant !== 'plain' && variant !== 'early' && variant !== 'close') return null;
  if (profit === null || !/^-?\d{1,12}\.\d{2}$/.test(profit)) return null;
  return { round, variant, entryCents, firstBuySecond, shares, profit };
}

export const mmss = (secs: number) => `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;

export function renderSvg(f: CollectibleFacts): string {
  const ink = INK[f.variant];
  const gain = !f.profit.startsWith('-');
  // Every interpolated value is a number, a fixed label or a validated money string.
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 520" role="img" aria-label="Case file ${f.round}: ${LABEL[f.variant]}">
  <rect width="400" height="520" fill="#0e2427"/>
  <path d="M40 80 h120 l20 -24 h180 v380 h-320 z" fill="#e9dfc4"/>
  <rect x="40" y="80" width="320" height="356" fill="#e9dfc4"/>
  <text x="64" y="128" font-family="Courier New, monospace" font-size="16" fill="#2a2418">Case file ${f.round}</text>
  <g transform="rotate(-4 200 200)">
    <rect x="72" y="156" width="256" height="64" fill="none" stroke="${ink}" stroke-width="5"/>
    <text x="200" y="200" text-anchor="middle" font-family="Impact, Arial Narrow, sans-serif" font-size="38" fill="${ink}">${LABEL[f.variant].toUpperCase()}</text>
  </g>
  <text x="64" y="288" font-family="Courier New, monospace" font-size="18" fill="#2a2418">Entry ${f.entryCents} cents a share</text>
  <text x="64" y="320" font-family="Courier New, monospace" font-size="18" fill="#2a2418">First buy at ${mmss(f.firstBuySecond)}</text>
  <text x="64" y="352" font-family="Courier New, monospace" font-size="18" fill="#2a2418">${f.shares} shares held at close</text>
  <text x="64" y="400" font-family="Courier New, monospace" font-size="22" font-weight="bold" fill="${gain ? '#2a2418' : '#a8321f'}">${gain ? '▲' : '▼'} $${f.profit.replace('-', '')} ${gain ? 'profit' : 'loss'}</text>
</svg>`;
}

/** Metaplex-style off-chain JSON. `base` is where this service is mounted, for the image link. */
export function renderMetadata(f: CollectibleFacts, base: string, query: string) {
  return {
    name: `Case file ${f.round}: ${LABEL[f.variant]}`,
    description: 'A Lineup case file. It records the case, the first buy of the culprit, the entry price and the profit.',
    image: `${base}/collectibles/image.svg?${query}`,
    external_url: base,
    attributes: [
      { trait_type: 'Variant', value: LABEL[f.variant] },
      { trait_type: 'Round', value: f.round },
      { trait_type: 'Entry price (cents)', value: f.entryCents },
      { trait_type: 'First buy (second)', value: f.firstBuySecond },
      { trait_type: 'Shares', value: f.shares },
      { trait_type: 'Profit (USDC)', value: f.profit },
    ],
  };
}
