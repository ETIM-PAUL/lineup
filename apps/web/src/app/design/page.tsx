import type { Metadata } from "next";
import { Button } from "@/components/Button";
import { CaseFolder } from "@/components/CaseFolder";
import { ClueLog, LatestClue } from "@/components/ClueFeed";
import { LineupWall } from "@/components/LineupWall";
import { RoundClock } from "@/components/RoundClock";
import { SuspectPlacard } from "@/components/SuspectPlacard";
import { FOLDERS, SUSPECTS } from "@/lib/mock-data";

export const metadata: Metadata = { title: "Design system | Lineup" };

const SWATCHES = [
  ["Wall", "#0a1b1e", "bg-wall"],
  ["Raised", "#112a2f", "bg-raised"],
  ["High", "#17363c", "bg-high"],
  ["Line", "#25505a", "bg-line"],
  ["Silhouette", "#06131a", "bg-silhouette"],
  ["Bone", "#efe8d5", "bg-bone"],
  ["Dim", "#a3b6b0", "bg-dim"],
  ["Tungsten (do this)", "#f4b73f", "bg-tungsten"],
  ["Tape (loss)", "#ec6a52", "bg-tape"],
  ["Ice (A)", "#7db4e8", "bg-ice"],
  ["Violet (B)", "#b195e8", "bg-violet"],
  ["Mint (C)", "#7fd6b0", "bg-mint"],
  ["Rose (D)", "#f0909f", "bg-rose"],
  ["Paper", "#e9dfc4", "bg-paper"],
];

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="py-8">
      <h2 className="mb-4 text-4xl">{title}</h2>
      {children}
    </section>
  );
}

export default function DesignPage() {
  return (
    <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <h1 className="text-6xl">Design system</h1>
      <p className="mt-3 max-w-prose text-dim">
        The lineup room at night. Amber is the lamp and means “do this”. Red is tape and means loss. The four suspects have hues of their own, and paper is only for things that were typed.
      </p>

      <Block title="Colour">
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
          {SWATCHES.map(([name, hex, cls]) => (
            <li key={name}>
              <div className={`h-14 ${cls}`} />
              <p className="mt-1 text-sm">{name}</p>
              <p className="num text-xs text-dim">{hex}</p>
            </li>
          ))}
        </ul>
        <p className="mt-3 max-w-prose text-sm text-dim">
          Suspects are never told apart by colour alone: each carries a letter (A to D) and its own silhouette. Gains show as a rising arrow, losses as a falling arrow in tape red.
        </p>
      </Block>

      <Block title="Type">
        <p className="font-display text-8xl font-extrabold leading-none">Big Shoulders</p>
        <p className="mt-2 text-sm text-dim">Headlines, odds, clocks and buttons. It reads like the numbers on a height chart.</p>
        <p className="mt-6 text-xl font-medium">Libre Franklin carries everything you read and act on: names, labels, prices, instructions.</p>
        <p className="num mt-1">0123456789 · $15.18 · 62% · 3:27</p>
        <p className="font-type mt-6 text-xl">Courier Prime is for paper only: the clue that was typed at the scene.</p>
      </Block>

      <Block title="Buttons">
        <div className="flex flex-wrap gap-3">
          <Button>Buy 10 shares of Mina</Button>
          <Button variant="quiet">Replay the reveal</Button>
          <Button variant="danger">Sell 10 shares of Mina</Button>
          <Button disabled>Trading resumes in 3s</Button>
        </div>
      </Block>

      <Block title="The wall">
        <LineupWall prices={[0.1, 0.07, 0.68, 0.15]} selected={2} plates={[{ delta: -8 }, { delta: -3 }, { delta: 12, held: 60 }, {}]} />
      </Block>

      <Block title="Statements">
        <div className="grid gap-2 sm:grid-cols-2">
          <SuspectPlacard suspect={SUSPECTS[0]!} />
          <SuspectPlacard suspect={SUSPECTS[2]!} selected />
        </div>
      </Block>

      <Block title="Clock">
        <div className="stage grid gap-8 p-6 sm:grid-cols-3">
          <RoundClock t={72} cluesShown={3} pauseUntil={65} closed={false} />
          <RoundClock t={62} cluesShown={3} pauseUntil={65} closed={false} />
          <RoundClock t={210} cluesShown={8} pauseUntil={0} closed />
        </div>
      </Block>

      <Block title="Clues">
        <div className="grid gap-6 md:grid-cols-2">
          <LatestClue cluesShown={3} />
          <ClueLog cluesShown={3} />
        </div>
      </Block>

      <Block title="Case files">
        <ul className="grid gap-6 sm:grid-cols-3">
          {[FOLDERS[0]!, FOLDERS[1]!, FOLDERS[2]!].map((f) => (
            <li key={f.id}>
              <CaseFolder {...f} />
            </li>
          ))}
        </ul>
      </Block>
    </main>
  );
}
