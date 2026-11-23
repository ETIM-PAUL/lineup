import idl from "./lineup.idl.json";

const errors = (idl as { errors?: { code: number; name: string; msg?: string }[] }).errors ?? [];

/** Plain-language messages for the errors a player can actually hit. The rest fall back to the program's own text. */
const FRIENDLY: Record<string, string> = {
  TradingClosed: "Trading is closed right now.",
  TradingPaused: "A clue just dropped. Trading resumes in a moment.",
  BadTradeSize: "Trade between 1 and 100 whole shares.",
  InsufficientFunds: "You do not have enough cash or shares for that trade.",
  Slippage: "The odds moved while you were trading. Try again.",
  Denied: "This wallet cannot join the round.",
  BadDeposit: "That deposit is outside the allowed range.",
  SpreadTooWide: "That trade would push the odds too far. Try fewer shares.",
  Unauthorized: "This wallet cannot trade that position.",
  InvalidState: "The round is not in a state where you can do that.",
  Paused: "The game is paused.",
};

/** Finds a program error code in whatever shape the RPC or wallet returned it. */
export function programErrorCode(e: unknown): number | null {
  const text = typeof e === "string" ? e : e instanceof Error ? e.message : JSON.stringify(e);
  const custom = /"Custom":\s*(\d+)/.exec(text) ?? /custom program error: 0x([0-9a-f]+)/i.exec(text);
  if (!custom) return null;
  return /0x/i.test(custom[0]) && !/"Custom"/.test(custom[0]) ? parseInt(custom[1]!, 16) : Number(custom[1]);
}

export function explainError(e: unknown): string {
  const code = programErrorCode(e);
  if (code !== null) {
    const known = errors.find((x) => x.code === code);
    if (known) return FRIENDLY[known.name] ?? known.msg ?? known.name;
  }
  const msg = e instanceof Error ? e.message : String(e);
  if (/User rejected|rejected the request|declined/i.test(msg)) return "You cancelled the request in your wallet.";
  if (/insufficient funds|0x1\b/i.test(msg) && !/Custom\"?:\s*60/.test(msg)) return "Not enough funds. You need test USDC for the deposit and a little SOL for fees.";
  if (/429|Too Many Requests/i.test(msg)) return "The network is busy. Try again in a few seconds.";
  if (/blockhash/i.test(msg)) return "The network was slow. Try again.";
  return msg.length > 140 ? `${msg.slice(0, 137)}…` : msg;
}
