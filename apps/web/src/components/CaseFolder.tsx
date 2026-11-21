import { usd } from "./tones";

/** A case-file collectible: a manila folder. Locked folders are dashed outlines. */
export function CaseFolder({
  id,
  title,
  variant,
  owned,
  entry,
  profit,
}: {
  id: string;
  title: string;
  variant: string;
  owned: boolean;
  entry: string;
  profit: number;
}) {
  if (!owned) {
    return (
      <article className="flex min-h-48 flex-col justify-between border-2 border-dashed border-line p-4 text-dim">
        <div>
          <p className="num text-sm">{id}</p>
          <h3 className="mt-1 text-3xl">{title}</h3>
        </div>
        <p className="text-sm">Hold the culprit at close to add this case file.</p>
      </article>
    );
  }
  const rare = variant === "Early read";
  return (
    <article className="relative mt-3 min-h-48 bg-paper p-4 pt-5 text-paper-ink">
      <span className="num absolute -top-3 left-4 bg-paper px-3 py-0.5 text-xs">{id}</span>
      <h3 className="text-3xl">{title}</h3>
      <p
        className={`mt-2 inline-block -rotate-2 border-2 px-2 py-0.5 font-display text-xl font-bold ${
          rare ? "border-[#9a5b00] text-[#9a5b00]" : "border-paper-ink/60 text-paper-ink/70"
        }`}
      >
        {variant}
      </p>
      <p className="mt-3 text-sm">{entry}</p>
      <p className="num mt-1 text-sm font-bold">
        <span aria-hidden="true">▲</span> {usd(profit)} profit
      </p>
    </article>
  );
}
