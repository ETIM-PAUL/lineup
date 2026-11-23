"use client";

import { fetchRounds, type RoundRow } from "@/lib/indexer";
import { usePolled } from "@/lib/use-polled";
import { ButtonLink } from "./Button";
import { mmss } from "./tones";

const LABEL = { live: "Live now", upcoming: "Next up", finished: "Finished" } as const;

function note(r: RoundRow, now: number): string {
  if (r.status === "live") return `Ends in ${mmss(r.endTs - now)}`;
  if (r.status === "upcoming") return r.startTs > now ? `Starts in ${mmss(r.startTs - now)}` : "Opening soon";
  if (r.state === "refund") return "Refunded";
  return r.winner !== null ? "Case solved" : "Waiting for the reveal";
}

/** Live and upcoming rounds from the indexer. */
export function RoundsList() {
  const { data, error, loading } = usePolled(() => fetchRounds(), 4_000);
  const rounds = data?.rounds ?? [];
  const now = data?.now ?? 0;
  const newestFinished = rounds.find((r) => r.status === "finished")?.roundId;
  return (
    <section className="mx-auto max-w-6xl px-4 py-10 sm:px-6" aria-labelledby="rounds-h">
      <h2 id="rounds-h" className="text-4xl">Rounds</h2>
      {error ? <p role="alert" className="mt-3 text-sm text-tape">{error}</p> : null}
      {loading && !data ? (
        <p role="status" className="mt-4 text-dim">Loading rounds…</p>
      ) : rounds.length === 0 ? (
        <p className="mt-4 border border-dashed border-line p-5 text-dim">No rounds yet. The next one shows here as soon as it is scheduled.</p>
      ) : (
        <ul className="mt-4 divide-y divide-line border-y border-line">
          {rounds.map((r) => (
            <li key={r.round} className="flex flex-wrap items-center gap-x-6 gap-y-2 py-4">
              <span className={`w-24 shrink-0 border-2 px-2 py-0.5 text-center font-display text-xl font-bold ${r.status === "live" ? "border-tungsten text-tungsten" : "border-line text-dim"}`}>
                {LABEL[r.status]}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-xl font-bold">Round {r.roundId}</p>
                <p className="text-sm text-dim">
                  {r.players} detective{r.players === 1 ? "" : "s"} · {note(r, now)}
                </p>
              </div>
              {r.status === "live" ? <ButtonLink href="/round">Join the round</ButtonLink> : null}
              {r.status === "finished" && r.roundId === newestFinished ? (
                <ButtonLink href="/round/reveal" variant="quiet">See the reveal</ButtonLink>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
