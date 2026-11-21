/**
 * Four standing figures, drawn to fit a 100x240 box with the head at the top.
 * Distinct outlines (bob, cap, bun, fedora) so suspects read without colour.
 */
const BODY: Record<number, React.ReactNode> = {
  // A: curator, bob haircut, long slim coat
  0: (
    <>
      <path d="M33 36Q33 6 50 6Q67 6 67 36L68 52Q60 44 50 44Q40 44 32 52Z" />
      <ellipse cx="50" cy="32" rx="11" ry="14" />
      <rect x="45" y="44" width="10" height="12" />
      <path d="M28 60Q50 50 72 60L77 156L23 156Z" />
      <rect x="37" y="154" width="10" height="86" />
      <rect x="53" y="154" width="10" height="86" />
    </>
  ),
  // B: night guard, cap, broad shoulders
  1: (
    <>
      <path d="M35 24Q50 4 65 24Z" />
      <rect x="29" y="23" width="42" height="5" />
      <ellipse cx="50" cy="38" rx="12" ry="14" />
      <rect x="43" y="50" width="14" height="10" />
      <path d="M16 66Q50 52 84 66L86 150L14 150Z" />
      <rect x="34" y="148" width="14" height="92" />
      <rect x="52" y="148" width="14" height="92" />
    </>
  ),
  // C: restorer, hair bun, arms at sides
  2: (
    <>
      <circle cx="50" cy="9" r="6" />
      <path d="M36 30Q36 12 50 12Q64 12 64 30L64 36L36 36Z" />
      <ellipse cx="50" cy="36" rx="11" ry="14" />
      <rect x="45" y="48" width="10" height="10" />
      <path d="M26 62Q50 52 74 62L76 150L24 150Z" />
      <rect x="16" y="64" width="9" height="82" />
      <rect x="75" y="64" width="9" height="82" />
      <rect x="37" y="148" width="11" height="92" />
      <rect x="52" y="148" width="11" height="92" />
    </>
  ),
  // D: dealer, fedora, long flared coat, cane
  3: (
    <>
      <path d="M38 22L40 8Q50 3 60 8L62 22Z" />
      <ellipse cx="50" cy="23" rx="25" ry="4.5" />
      <ellipse cx="50" cy="37" rx="11" ry="13" />
      <rect x="45" y="48" width="10" height="10" />
      <path d="M26 62Q50 52 74 62L84 214L16 214Z" />
      <rect x="37" y="212" width="10" height="28" />
      <rect x="53" y="212" width="10" height="28" />
      <rect x="86" y="96" width="3" height="144" />
    </>
  ),
};

export function Silhouette({
  id,
  color,
  className = "",
}: {
  id: number;
  color: string;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 100 240"
      preserveAspectRatio="xMidYMax meet"
      className={className}
      aria-hidden="true"
      style={{
        fill: "var(--silhouette)",
        color,
        filter: `drop-shadow(1.5px 0 0 ${color}) drop-shadow(-1.5px 0 0 ${color})`,
      }}
    >
      {BODY[id] ?? BODY[0]}
    </svg>
  );
}
