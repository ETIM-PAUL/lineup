/**
 * Reads the program's events out of transaction logs. Anchor writes each event as a "Program data: <base64>" line:
 * an 8-byte discriminator, then the fields. Only events from our own program (and only while it is the innermost
 * running program) are kept, so a lookalike log from another program cannot forge an event.
 */
import { BorshEventCoder, type Idl } from '@anchor-lang/core';

export type GameEvent =
  | { name: 'Joined'; round: string; owner: string; deposit: bigint }
  | { name: 'Claimed'; round: string; owner: string; payout: bigint; deposit: bigint; culpritShares: bigint }
  | { name: 'Refunded'; round: string; owner: string; amount: bigint }
  | { name: 'CaseRevealed'; round: string; case: string; culprit: number; outcome: number }
  | { name: 'CaseFileMinted'; round: string; owner: string; asset: string; variant: number; entryMicro: bigint; profitMicro: bigint };

const camel = (k: string) => k.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
const big = (x: unknown) => BigInt((x as { toString(): string }).toString());
const key = (x: unknown) => (x as { toBase58(): string }).toBase58();

export function eventParser(idl: Idl) {
  const coder = new BorshEventCoder(idl);
  const programId = idl.address;
  return {
    /** Events emitted by our program in this transaction's logs, in order. */
    parse(logs: string[]): GameEvent[] {
      const out: GameEvent[] = [];
      const stack: string[] = [];
      for (const line of logs) {
        const invoke = /^Program (\w+) invoke \[\d+\]/.exec(line);
        if (invoke) {
          stack.push(invoke[1]!);
          continue;
        }
        if (/^Program \w+ (success|failed)/.test(line)) {
          stack.pop();
          continue;
        }
        const data = /^Program data: (.+)$/.exec(line);
        if (!data || stack[stack.length - 1] !== programId) continue;
        let decoded: { name: string; data: Record<string, unknown> } | null;
        try {
          decoded = coder.decode(data[1]!) as { name: string; data: Record<string, unknown> } | null;
        } catch {
          continue;
        }
        if (!decoded) continue;
        const ev = decoded;
        const d = Object.fromEntries(Object.entries(ev.data).map(([k, v]) => [camel(k), v])) as Record<string, unknown>;
        switch (ev.name) {
          case 'Joined':
            out.push({ name: 'Joined', round: key(d.round), owner: key(d.owner), deposit: big(d.deposit) });
            break;
          case 'Claimed':
            out.push({ name: 'Claimed', round: key(d.round), owner: key(d.owner), payout: big(d.payout), deposit: big(d.deposit), culpritShares: big(d.culpritShares) });
            break;
          case 'Refunded':
            out.push({ name: 'Refunded', round: key(d.round), owner: key(d.owner), amount: big(d.amount) });
            break;
          case 'CaseRevealed':
            out.push({ name: 'CaseRevealed', round: key(d.round), case: key(d.case), culprit: Number(d.culprit), outcome: Number(d.outcome) });
            break;
          case 'CaseFileMinted':
            out.push({ name: 'CaseFileMinted', round: key(d.round), owner: key(d.owner), asset: key(d.asset), variant: Number(d.variant), entryMicro: big(d.entryMicro), profitMicro: big(d.profitMicro) });
            break;
        }
      }
      return out;
    },
  };
}
