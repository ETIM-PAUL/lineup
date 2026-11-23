"use client";

import { fetchRounds } from "@/lib/indexer";
import { usePolled } from "@/lib/use-polled";
import { ButtonLink } from "./Button";
import { mmss } from "./tones";

/**
 * The plate on the floor of the lobby: what is happening right now, and the one thing to do about it.
 * If the round list is unavailable it falls back to the simulated round, so the lobby always has a next step.
 */
export function LiveStrip() {
  const { data } = usePolled(() => fetchRounds(), 4_000);
  const now = data?.now ?? 0;
  const live = data?.rounds.find((r) => r.status === "live");
  const next = data?.rounds.filter((r) => r.status === "upcoming").sort((a, b) => a.startTs - b.startTs)[0];

  let line: React.ReactNode;
  let cta: React.ReactNode;
  if (live) {
    line = (
      <>
        <span className="mr-2 inline-block h-2.5 w-2.5 animate-pulse rounded-full bg-tape align-middle motion-reduce:animate-none" aria-hidden="true" />
        <span className="font-semibold">Round {live.roundId} is live</span>
        <span className="num text-dim"> · {live.players} detective{live.players === 1 ? "" : "s"} · ends in {mmss(live.endTs - now)}</span>
      </>
    );
    cta = <ButtonLink href="/round">Join the round</ButtonLink>;
  } else if (next) {
    line = (
      <>
        <span className="font-semibold">Round {next.roundId} is next</span>
        <span className="num text-dim"> · {next.startTs > now ? `starts in ${mmss(next.startTs - now)}` : "opening soon"}</span>
      </>
    );
    cta = <ButtonLink href="/round">Get ready</ButtonLink>;
  } else {
    line = (
      <>
        <span className="font-semibold">No round is running right now</span>
        <span className="text-dim"> · try one with bot traders while you wait</span>
      </>
    );
    cta = <ButtonLink href="/round/demo">Play a simulated round</ButtonLink>;
  }

  return (
    <div className="floor">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-4 sm:px-6" role="status">
        <p className="text-base">{line}</p>
        <div className="flex flex-wrap items-center gap-3">
          {cta}
          <ButtonLink href="/collection" variant="quiet">
            See case files
          </ButtonLink>
        </div>
      </div>
    </div>
  );
}
