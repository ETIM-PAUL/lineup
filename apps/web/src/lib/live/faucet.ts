import { FAUCET_URL } from "./config";

/** Asks the devnet faucet for test USDC. Returns null on success, or a message the player can act on. */
export async function requestTestUsdc(wallet: string, f: typeof fetch = fetch, url: string = FAUCET_URL): Promise<string | null> {
  if (!url) return "There is no test-USDC faucet configured. Ask the host for devnet USDC.";
  try {
    const r = await f(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet }) });
    if (r.ok) return null;
    const body = (await r.json().catch(() => ({}))) as { error?: string };
    return body.error ?? `The faucet said no (${r.status}). Try again in a minute.`;
  } catch {
    return "Could not reach the faucet. Check your connection and try again.";
  }
}
