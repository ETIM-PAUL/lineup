import type { Metadata } from "next";
import { CaseFolder } from "@/components/CaseFolder";
import { FOLDERS } from "@/lib/mock-data";

export const metadata: Metadata = { title: "Case files | Lineup" };

const VARIANTS = [
  { name: "Early read", rule: "You held the culprit before the third clue and paid under 35 cents a share." },
  { name: "Close call", rule: "You bought the culprit in the last minute, after the odds had already moved." },
  { name: "Plain file", rule: "You held the culprit at close. Every winner gets at least this." },
];

export default function CollectionPage() {
  return (
    <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <h1 className="text-6xl">Case files</h1>
      <p className="mt-3 max-w-prose">
        Each case you solve becomes a collectible that records the case, your entry price and your profit. The earlier and cheaper your
        read, the rarer the file.
      </p>

      <ul className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {FOLDERS.map((f) => (
          <li key={f.id}>
            <CaseFolder {...f} />
          </li>
        ))}
      </ul>

      <section className="mt-12" aria-labelledby="variants-h">
        <h2 id="variants-h" className="text-4xl">Rarities</h2>
        <dl className="mt-3 max-w-prose divide-y divide-line border-y border-line">
          {VARIANTS.map((v) => (
            <div key={v.name} className="py-3">
              <dt className="font-display text-2xl font-bold">{v.name}</dt>
              <dd className="text-sm text-dim">{v.rule}</dd>
            </div>
          ))}
        </dl>
      </section>
    </main>
  );
}
