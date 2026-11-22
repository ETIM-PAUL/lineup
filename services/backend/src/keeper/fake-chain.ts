/** A model of the on-chain rules the keeper depends on (test support). It rejects anything the program would reject. */
import { DEFAULT_CONFIG, type Action, type Snapshot } from './decide';
import type { Chain, Secret } from './keeper';

export const START = 10_000;
export const END = START + 240;
const cfg = DEFAULT_CONFIG;

/** A model of the on-chain rules the keeper depends on. It rejects anything the program would reject. */
export class FakeChain implements Chain {
  t = START - 1_000;
  status: Snapshot['round']['status'] = 'scheduled';
  draw: Snapshot['draw'] = 'none';
  drawRequestedAt = 0;
  place: Snapshot['market']['place'] = 'missing';
  trading = true;
  nextClue = 0;
  rollup: string[];
  sent: string[] = [];
  failNext: Record<string, number> = {};
  oracleDelay = 3;
  /** Called with the secret at each clue release, like the program's hash check. */
  onRelease: (index: number, secret: Secret | undefined) => void = () => {};
  constructor(positions = 3) {
    this.rollup = Array.from({ length: positions }, (_, i) => `pos${i}`);
  }
  now = () => this.t;
  async sleep(ms: number) {
    this.t += ms / 1000;
  }
  async snapshot(): Promise<Snapshot> {
    if (this.draw === 'requested' && this.t >= this.drawRequestedAt + this.oracleDelay) this.draw = 'drawn';
    return {
      round: { status: this.status, startTs: START, endTs: END },
      draw: this.draw,
      market: { place: this.place, trading: this.trading, nextClue: this.nextClue },
      positionsOnRollup: [...this.rollup],
    };
  }
  async exec(a: Exclude<Action, { kind: 'wait' } | { kind: 'done' }>, secret?: Secret) {
    const left = this.failNext[a.kind] ?? 0;
    if (left > 0) {
      this.failNext[a.kind] = left - 1;
      throw new Error('network hiccup');
    }
    const need = (ok: boolean, why: string) => {
      if (!ok) throw new Error(`program rejects ${a.kind}: ${why}`);
    };
    switch (a.kind) {
      case 'request_draw':
        need(this.status === 'scheduled' && this.draw === 'none', 'state');
        this.draw = 'requested';
        this.drawRequestedAt = this.t;
        break;
      case 'open_round':
        need(this.status === 'scheduled' && this.draw === 'drawn', 'not drawn');
        this.status = 'open';
        this.place = 'base';
        break;
      case 'delegate_market':
        need(this.status === 'open' && this.place === 'base' && this.t < END, 'state');
        this.place = 'rollup';
        break;
      case 'release_clue':
        need(this.place === 'rollup' && this.t < END, 'not on the rollup');
        need(a.index === this.nextClue, 'out of order');
        need(this.t >= START + a.index * cfg.clueIntervalSecs, 'clue not due');
        need(secret?.kind === 'clue' && secret.index === a.index, 'no secret');
        this.onRelease(a.index, secret);
        this.nextClue++;
        break;
      case 'close_market':
        need(this.place === 'rollup' && this.t >= END, 'round has not ended');
        this.place = 'base';
        this.trading = false;
        break;
      case 'finalize_close':
        need(this.place === 'base' && !this.trading && this.status === 'open', 'state');
        this.status = 'closed';
        break;
      case 'reveal':
        need(this.status === 'closed', 'not closed');
        need(secret?.kind === 'culprit', 'no secret');
        this.status = 'revealed';
        break;
      case 'undelegate_positions':
        need(this.t >= END, 'only after the end');
        for (const p of a.positions) {
          need(this.rollup.includes(p), 'not delegated');
          this.rollup = this.rollup.filter((x) => x !== p);
        }
        break;
    }
    this.sent.push(a.kind === 'release_clue' ? `release_clue:${a.index}` : a.kind);
  }
}

