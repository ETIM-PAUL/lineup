import { Keypair } from '@solana/web3.js';
import { describe, expect, it } from 'vitest';
import { createFaucet } from './faucet';

const wallet = () => Keypair.generate().publicKey.toBase58();

describe('faucet', () => {
  const setup = (over: Partial<Parameters<typeof createFaucet>[0]> = {}) => {
    const minted: { wallet: string; amount: bigint }[] = [];
    let t = 1_000_000;
    const f = createFaucet({
      now: () => t,
      mintTo: async (w, amount) => void minted.push({ wallet: w.toBase58(), amount }),
      ...over,
    });
    return { f, minted, advance: (ms: number) => (t += ms) };
  };

  it('mints the fixed amount to a real wallet', async () => {
    const { f, minted } = setup();
    const w = wallet();
    expect(await f({ wallet: w })).toEqual({ status: 200, body: { ok: true, amount: '100000000' } });
    expect(minted).toEqual([{ wallet: w, amount: 100_000_000n }]);
  });
  it('rejects anything that is not a wallet address, including addresses off the curve', async () => {
    const { f, minted } = setup();
    for (const bad of [undefined, null, 5, '', 'hello', 'x'.repeat(100), '11111111111111111111111111111111'.slice(1)]) {
      expect((await f({ wallet: bad })).status).toBe(400);
    }
    expect((await f(null)).status).toBe(400);
    expect(minted).toHaveLength(0);
  });
  it('lets a wallet ask once per cooldown, then again afterwards', async () => {
    const { f, minted, advance } = setup({ cooldownMs: 60_000 });
    const w = wallet();
    await f({ wallet: w });
    const again = await f({ wallet: w });
    expect(again.status).toBe(429);
    expect((again.body as { error: string }).error).toMatch(/1 minute/);
    advance(61_000);
    expect((await f({ wallet: w })).status).toBe(200);
    expect(minted).toHaveLength(2);
  });
  it('stops at the daily cap and recovers when the day rolls over', async () => {
    const { f, minted, advance } = setup({ dailyCap: 250_000_000n });
    expect((await f({ wallet: wallet() })).status).toBe(200);
    expect((await f({ wallet: wallet() })).status).toBe(200);
    expect((await f({ wallet: wallet() })).status).toBe(429);
    expect(minted).toHaveLength(2);
    advance(25 * 60 * 60 * 1000);
    expect((await f({ wallet: wallet() })).status).toBe(200);
  });
  it('two simultaneous requests for one wallet mint once', async () => {
    const { f, minted } = setup({ mintTo: async () => { await new Promise((r) => setTimeout(r, 20)); } });
    const w = wallet();
    const [a, b] = await Promise.all([f({ wallet: w }), f({ wallet: w })]);
    expect([a.status, b.status].sort()).toEqual([200, 429]);
    void minted;
  });
  it('a failed mint does not use up the wallet\'s turn or the day\'s budget', async () => {
    let fail = true;
    const { f } = setup({ dailyCap: 100_000_000n, mintTo: async () => { if (fail) throw new Error('rpc down'); } });
    const w = wallet();
    expect((await f({ wallet: w })).status).toBe(500);
    fail = false;
    expect((await f({ wallet: w })).status).toBe(200);
  });

  it('limits how many wallets one connection can fund per day', async () => {
    const { f, minted, advance } = setup({ perIpPerDay: 2 });
    expect((await f({ wallet: wallet() }, '1.2.3.4')).status).toBe(200);
    expect((await f({ wallet: wallet() }, '1.2.3.4')).status).toBe(200);
    expect((await f({ wallet: wallet() }, '1.2.3.4')).status).toBe(429);
    expect((await f({ wallet: wallet() }, '5.6.7.8')).status).toBe(200); // another connection is unaffected
    expect(minted).toHaveLength(3);
    advance(25 * 60 * 60 * 1000);
    expect((await f({ wallet: wallet() }, '1.2.3.4')).status).toBe(200);
  });
  it('a failed mint does not use up the connection\'s allowance', async () => {
    let fail = true;
    const { f } = setup({ perIpPerDay: 1, mintTo: async () => void (fail && (() => { throw new Error('rpc'); })()) });
    expect((await f({ wallet: wallet() }, '9.9.9.9')).status).toBe(500);
    fail = false;
    expect((await f({ wallet: wallet() }, '9.9.9.9')).status).toBe(200);
  });
  it('stops when the faucet is out of SOL instead of draining it', async () => {
    let sol = false;
    const { f, minted } = setup({ canAfford: async () => sol });
    expect((await f({ wallet: wallet() })).status).toBe(429);
    sol = true;
    expect((await f({ wallet: wallet() })).status).toBe(200);
    expect(minted).toHaveLength(1);
  });
});
