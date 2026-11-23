import type { MockSuspect } from "@/lib/mock-data";
import { TONE } from "./tones";

/**
 * What a suspect said to the police, as a statement card. Odds and holdings are on the wall's name plates, so this card
 * is only about the person: who they are and what they claim. Tapping it picks the suspect for trading.
 */
export function SuspectPlacard({
  suspect,
  selected = false,
  onClick,
}: {
  suspect: MockSuspect;
  selected?: boolean;
  onClick?: () => void;
}) {
  const tone = TONE[suspect.tone];
  const body = (
    <>
      <span className="flex items-center gap-2.5">
        <span className={`flex h-7 w-7 shrink-0 items-center justify-center font-display text-xl font-extrabold leading-none text-wall ${tone.bg}`} aria-hidden="true">
          {suspect.letter}
        </span>
        <span className="min-w-0">
          <span className="block truncate font-semibold leading-tight">{suspect.name}</span>
          <span className="block truncate text-sm text-dim">{suspect.role}</span>
        </span>
      </span>
      {suspect.statement ? <span className="mt-2.5 block text-[0.95rem] leading-snug text-bone/85">“{suspect.statement}”</span> : null}
    </>
  );
  const cls = `block w-full border-l-[3px] bg-raised px-4 py-3 text-left ${tone.border} ${selected ? "bg-high" : ""}`;
  return onClick ? (
    <button type="button" onClick={onClick} aria-pressed={selected} className={`${cls} transition-colors hover:bg-high`}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}
