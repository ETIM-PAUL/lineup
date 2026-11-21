import { ButtonLink } from "@/components/Button";
import { LineupWall } from "@/components/LineupWall";
import { ROUNDS } from "@/lib/mock-data";

const STEPS = [
  { title: "Read the case", body: "Four suspects, one crime. The answer is sealed before trading starts." },
  { title: "Trade on the clues", body: "A clue drops every 30 seconds. Buy the suspects you believe, sell the ones you don't." },
  { title: "Watch the reveal", body: "The culprit is checked against the sealed answer. Every share of the guilty suspect pays $1." },
  { title: "Claim and collect", body: "Take your payout and mint a case file that records what you paid and what you won." },
];

export default function Lobby() {
  return (
    <main>
      <section className="blinds border-b border-line">
        <div className="mx-auto grid max-w-6xl items-center gap-8 px-4 py-10 sm:px-6 lg:grid-cols-[1fr_28rem] lg:py-16">
          <div>
            <h1 className="text-7xl sm:text-8xl lg:text-9xl">Every suspect is a stock.</h1>
            <p className="mt-6 max-w-md text-lg">
              Clues drop live and prices move. Work out who did it before the crowd does, and keep what you win.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <ButtonLink href="/round">Join the live round</ButtonLink>
              <ButtonLink href="/collection" variant="quiet">
                See case files
              </ButtonLink>
            </div>
            <p className="mt-4 text-sm text-dim">Devnet funds only. Nothing here is real money.</p>
          </div>
          <LineupWall prices={[0.18, 0.1, 0.54, 0.18]} animateIn className="!h-80 sm:!h-96" />
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-10 sm:px-6" aria-labelledby="rounds-h">
        <h2 id="rounds-h" className="text-4xl">Rounds</h2>
        <ul className="mt-4 divide-y divide-line border-y border-line">
          {ROUNDS.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-x-6 gap-y-2 py-4">
              <span
                className={`w-24 shrink-0 border-2 px-2 py-0.5 text-center font-display text-xl font-bold ${
                  r.status === "live" ? "border-tungsten text-tungsten" : "border-line text-dim"
                }`}
              >
                {r.status === "live" ? "Live now" : r.status === "next" ? "Next up" : "Finished"}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-xl font-bold">{r.caseTitle}</p>
                <p className="text-sm text-dim">
                  {r.detectives} detectives · {r.note}
                </p>
              </div>
              {r.status === "live" ? <ButtonLink href="/round">Join the round</ButtonLink> : null}
              {r.status === "done" ? (
                <ButtonLink href="/round/reveal" variant="quiet">
                  See the reveal
                </ButtonLink>
              ) : null}
            </li>
          ))}
        </ul>
      </section>

      <section className="mx-auto max-w-6xl px-4 pb-16 sm:px-6" aria-labelledby="how-h">
        <h2 id="how-h" className="text-4xl">How a round works</h2>
        <ol className="mt-4 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((s, i) => (
            <li key={s.title} className="border-t-2 border-line pt-3">
              <p className="font-display text-5xl font-bold leading-none text-tungsten">{i + 1}</p>
              <h3 className="mt-2 text-2xl">{s.title}</h3>
              <p className="mt-1 text-sm text-dim">{s.body}</p>
            </li>
          ))}
        </ol>
      </section>
    </main>
  );
}
