/**
 * Checks a reveal bundle against the hashes sealed on chain, in the browser. The formulas are docs/phase-02 section 3
 * (the same ones `@lineup/shared/commit` uses on the server, which needs node:crypto, so this uses WebCrypto).
 */
export interface Bundle {
  case_id: string;
  culprit: number;
  culprit_salt: string;
  clues: { index: number; text: string; salt: string }[];
  solution: { explanation: string; clue_notes: string[]; attributes: unknown };
}

const enc = new TextEncoder();
const hexBytes = (h: string) => {
  if (!/^([0-9a-f]{2})*$/i.test(h)) throw new Error("not hex");
  return Uint8Array.from(h.match(/../g) ?? [], (b) => parseInt(b, 16));
};
const cat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};
const sha = async (...parts: Uint8Array[]) => new Uint8Array(await crypto.subtle.digest("SHA-256", cat(...parts)));
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Empty when all nine hashes match the chain. */
export async function verifyBundle(
  b: Bundle,
  onchain: { caseId: Uint8Array; culpritCommit: Uint8Array; clueCommits: Uint8Array[] },
): Promise<string[]> {
  const problems: string[] = [];
  try {
    const c = await sha(enc.encode("lineup:culprit:v1"), onchain.caseId, Uint8Array.of(b.culprit), hexBytes(b.culprit_salt));
    if (!same(c, onchain.culpritCommit)) problems.push("The culprit does not match what was sealed before the round.");
  } catch {
    problems.push("The culprit proof is malformed.");
  }
  if (b.clues.length !== 8) problems.push("A case has 8 clues.");
  for (const clue of b.clues) {
    try {
      const h = await sha(enc.encode("lineup:clue:v1"), onchain.caseId, Uint8Array.of(clue.index), hexBytes(clue.salt), enc.encode(clue.text.normalize("NFC")));
      const want = onchain.clueCommits[clue.index];
      if (!want || !same(h, want)) problems.push(`Clue ${clue.index + 1} does not match what was sealed.`);
    } catch {
      problems.push(`Clue ${clue.index + 1} proof is malformed.`);
    }
  }
  return problems;
}
