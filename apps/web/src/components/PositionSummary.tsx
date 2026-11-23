"use client";

import { useCase } from "@/lib/case-context";
import { currentPrices, type RoundState } from "@/lib/mock-round";
import { TONE, usd } from "./tones";

/** What the player holds, what it cost on average, and what it is worth at the current odds. */
export function PositionSummary({ state }: { state: RoundState }) {
  const { suspects: SUSPECTS } = useCase();
  const prices = currentPrices(state);
  const rows = SUSPECTS.map((s, i) => ({ s, i, shares: state.pos.shares[i] ?? 0 })).filter((r) => r.shares > 0);
  const value = rows.reduce((a, r) => a + r.shares * (prices[r.i] ?? 0), 0);
  const cost = rows.reduce((a, r) => a + (state.pos.cost[r.i] ?? 0), 0);
  const pnl = value - cost;
  return (
    <section aria-label="Your position" className="surface p-4 lg:p-5">
      <div className="flex items-baseline justify-between">
        <h2 className="text-2xl">Your position</h2>
        <p className="num text-sm text-dim">
          Cash <span className="font-semibold text-bone">{usd(state.pos.cash)}</span>
        </p>
      </div>
      {rows.length === 0 ? (
        <p className="mt-2 text-sm text-dim">No shares yet. Pick a suspect on the wall and buy when you think the odds are too low.</p>
      ) : (
        <table className="num mt-2 w-full text-sm">
          <thead className="text-left text-xs text-dim">
            <tr>
              <th className="py-1 font-normal">Suspect</th>
              <th className="py-1 text-right font-normal">Shares</th>
              <th className="py-1 text-right font-normal">Avg price</th>
              <th className="py-1 text-right font-normal">Profit or loss</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ s, i, shares }) => {
              const c = state.pos.cost[i] ?? 0;
              const pl = shares * (prices[i] ?? 0) - c;
              return (
                <tr key={s.id} className="border-t border-line/60">
                  <td className="py-1.5">
                    <span className={`mr-1.5 inline-flex h-5 w-5 items-center justify-center font-display text-base font-extrabold leading-none text-wall ${TONE[s.tone].bg}`} aria-hidden="true">
                      {s.letter}
                    </span>
                    {s.name.split(" ")[0]}
                  </td>
                  <td className="py-1.5 text-right">{shares}</td>
                  <td className="py-1.5 text-right">{usd(c / shares)}</td>
                  <td className={`py-1.5 text-right ${pl >= 0 ? "" : "text-tape"}`}>
                    <span aria-hidden="true">{pl >= 0 ? "▲" : "▼"}</span> {usd(Math.abs(pl))}
                    <span className="sr-only">{pl >= 0 ? " profit" : " loss"}</span>
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="border-t border-line font-semibold">
              <td className="py-1.5" colSpan={3}>
                Open positions
              </td>
              <td className={`py-1.5 text-right ${pnl >= 0 ? "" : "text-tape"}`}>
                <span aria-hidden="true">{pnl >= 0 ? "▲" : "▼"}</span> {usd(Math.abs(pnl))}
                <span className="sr-only">{pnl >= 0 ? " profit" : " loss"}</span>
              </td>
            </tr>
          </tfoot>
        </table>
      )}
    </section>
  );
}
