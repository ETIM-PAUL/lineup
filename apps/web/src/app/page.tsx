import { LineupWall } from "@/components/LineupWall";
import { LiveStrip } from "@/components/LiveStrip";
import { RoundsList } from "@/components/RoundsList";
import { RoundTimeline } from "@/components/RoundTimeline";

export default function Lobby() {
  return (
    <main>
      {/* The hero is the room itself: the headline, the four suspects standing in the lamp light, and the live round on the floor. */}
      <section className="stage overflow-hidden" aria-label="Lineup">
        <div className="mx-auto grid max-w-6xl items-center gap-2 px-4 pt-10 sm:px-6 lg:grid-cols-[minmax(0,33rem)_minmax(0,1fr)] lg:gap-8 lg:pt-12">
          <div className="pb-2 lg:pb-12">
            <h1 className="text-[4rem] sm:text-8xl lg:text-[6.25rem]">Every suspect is a stock.</h1>
            <p className="mt-6 max-w-sm text-lg text-bone/85">
              Clues land live and the odds move. Work out who did it before the crowd does, and keep what you win.
            </p>
            <p className="mt-3 text-sm text-dim">Devnet funds only. Nothing here is real money.</p>
          </div>
          <LineupWall bare animateIn prices={[0.18, 0.1, 0.54, 0.18]} plates={[{}, {}, {}, {}]} className="h-[22rem] sm:h-[27rem]" />
        </div>
        <LiveStrip />
      </section>

      <RoundTimeline />
      <RoundsList />
    </main>
  );
}
