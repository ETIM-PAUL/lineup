import { CLUE_COUNT, CLUE_INTERVAL_SECS, CLUE_PAUSE_SECS, ROUND_LENGTH_SECS } from "@lineup/shared";
import { mmss } from "./tones";

const STEPS = [
  { title: "Read the case", body: "Four suspects, one crime. The answer is sealed with a hash before anyone trades, so nobody can change it." },
  { title: "Trade on the clues", body: `A clue lands every ${CLUE_INTERVAL_SECS} seconds. Trading pauses for ${CLUE_PAUSE_SECS} seconds so nobody can act on it first. Buy who you believe, sell who you don't.` },
  { title: "Watch the reveal", body: "The answer is checked against the seal. Every share of the guilty suspect pays $1; everything else pays nothing." },
  { title: "Claim and collect", body: "Take your payout and mint a case file that records your entry price and your profit." },
];

/** A round, drawn to scale: four minutes, eight clues, the moment trading stops. Then the same story in words. */
export function RoundTimeline() {
  return (
    <section className="mx-auto max-w-6xl px-4 py-14 sm:px-6" aria-labelledby="how-h">
      <h2 id="how-h" className="text-5xl">A round takes four minutes</h2>

      <div className="mt-8" aria-hidden="true">
        <div className="relative h-14">
          <div className="absolute inset-x-0 top-6 h-1 bg-high" />
          {Array.from({ length: CLUE_COUNT }, (_, i) => (
            <div key={i} className={`absolute top-0 ${i === 0 ? "" : "-translate-x-1/2"}`} style={{ left: `${((i * CLUE_INTERVAL_SECS) / ROUND_LENGTH_SECS) * 100}%` }}>
              <div className={`h-7 w-3 bg-paper ${i === 0 ? "" : "mx-auto"}`} />
              <p className={`num mt-4 text-xs text-dim ${i === 0 ? "" : "text-center"}`}>{mmss(i * CLUE_INTERVAL_SECS)}</p>
            </div>
          ))}
          <div className="absolute right-0 top-0 translate-x-0">
            <div className="ml-auto h-7 w-3 bg-tape" />
            <p className="num mt-4 text-right text-xs text-bone">{mmss(ROUND_LENGTH_SECS)}</p>
          </div>
        </div>
        <div className="mt-1 flex justify-between text-sm text-dim">
          <span>Clues land on the paper strips</span>
          <span className="text-tape">Trading stops</span>
        </div>
      </div>

      <ol className="mt-10 grid gap-x-8 gap-y-8 sm:grid-cols-2 lg:grid-cols-4">
        {STEPS.map((s, i) => (
          <li key={s.title}>
            <p className="font-display text-6xl font-extrabold leading-none text-dim/45">{i + 1}</p>
            <h3 className="mt-2 text-2xl">{s.title}</h3>
            <p className="mt-1.5 text-[0.95rem] text-dim">{s.body}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}
