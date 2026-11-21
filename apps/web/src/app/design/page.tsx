import type { Metadata } from "next";
import { Button } from "@/components/Button";
import { CaseFolder } from "@/components/CaseFolder";
import { ClueFeed } from "@/components/ClueFeed";
import { EvidenceTape } from "@/components/EvidenceTape";
import { LineupWall } from "@/components/LineupWall";
import { PriceTicker } from "@/components/PriceTicker";
import { SuspectPlacard } from "@/components/SuspectPlacard";
import { FOLDERS, SUSPECTS } from "@/lib/mock-data";

export const metadata: Metadata = { title: "Design system | Lineup" };

const SWATCHES = [
  ["Wall", "#0e2427", "bg-wall"],
  ["Raised", "#153237", "bg-raised"],
  ["Line", "#24505a", "bg-line"],
  ["Silhouette", "#07151a", "bg-silhouette"],
  ["Bone", "#ede6d3", "bg-bone"],
  ["Dim", "#a9b8b3", "bg-dim"],
  ["Tungsten (A)", "#f4b73f", "bg-tungsten"],
  ["Ice (B)", "#7db4e8", "bg-ice"],
  ["Violet (C)", "#b195e8", "bg-violet"],
  ["Mint (D)", "#7fd6b0", "bg-mint"],
  ["Tape (loss)", "#e2573f", "bg-tape"],
  ["Paper", "#e9dfc4", "bg-paper"],
];

const HISTORY = Array.from({ length: 30 }, (_, k) => ({
  t: k * 8,
  p: [0.25 - k * 0.004, 0.25 - k * 0.006, 0.25 + k * 0.012, 0.25 - k * 0.002],
}));

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-line py-8">
      <h2 className="mb-4 text-4xl">{title}</h2>
      {children}
    </section>
  );
}

export default function DesignPage() {
  return (
    <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <h1 className="text-6xl">Design system</h1>
      <p className="mt-3 max-w-prose">
        The lineup room at night: a teal wall, bone paper, and four evidence-tag colours. Components here are the ones the app is built from.
      </p>

      <Block title="Colour">
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
          {SWATCHES.map(([name, hex, cls]) => (
            <li key={name}>
              <div className={`h-14 border border-line ${cls}`} />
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
        <p className="mt-2 text-sm text-dim">Headlines, odds, buttons. Reads like the numbers on a height chart.</p>
        <p className="mt-6 text-xl">Courier Prime carries the evidence: clues, statements, labels and prices.</p>
        <p className="num mt-1">0123456789 · $15.18 · 62% · 3:27</p>
      </Block>

      <Block title="Buttons">
        <div className="flex flex-wrap gap-3">
          <Button>Buy 10 shares of Mina</Button>
          <Button variant="quiet">Replay the reveal</Button>
          <Button variant="danger">Sell 10 shares of Mina</Button>
          <Button disabled>Trading resumes in 3s</Button>
        </div>
      </Block>

      <Block title="Lineup wall">
        <LineupWall prices={[0.1, 0.07, 0.68, 0.15]} />
      </Block>

      <Block title="Suspect placards">
        <div className="grid gap-3 sm:grid-cols-2">
          <SuspectPlacard suspect={SUSPECTS[0]!} price={0.1} delta={-8} showStatement />
          <SuspectPlacard suspect={SUSPECTS[2]!} price={0.68} delta={12} held={60} selected />
        </div>
      </Block>

      <Block title="Price ticker">
        <PriceTicker history={HISTORY} t={232} />
      </Block>

      <Block title="Countdown tape">
        <div className="space-y-3">
          <EvidenceTape t={72} cluesShown={3} pauseUntil={65} closed={false} />
          <EvidenceTape t={62} cluesShown={3} pauseUntil={65} closed={false} />
          <EvidenceTape t={240} cluesShown={8} pauseUntil={0} closed />
        </div>
      </Block>

      <Block title="Clue feed">
        <div className="max-w-md">
          <ClueFeed cluesShown={3} t={75} />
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
