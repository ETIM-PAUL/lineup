/**
 * Mock content for the phase 5 wireframes.
 * Public fields only: no culprit, rules or attributes ever go into the client bundle.
 * Text mirrors packages/case-generator/cases/lineup-001.json.
 */
export interface MockSuspect {
  id: number;
  letter: "A" | "B" | "C" | "D";
  name: string;
  role: string;
  statement: string;
  /** Tailwind color token name, see globals.css */
  tone: "tungsten" | "ice" | "violet" | "mint";
}

export const SUSPECTS: MockSuspect[] = [
  { id: 0, letter: "A", name: "Vera Lindqvist", role: "Gallery curator", tone: "tungsten", statement: "That painting is the heart of this gallery. Whoever took it will answer to me." },
  { id: 1, letter: "B", name: "Dominic Cruz", role: "Night guard", tone: "ice", statement: "Six years on nights here and I've never lost so much as a pamphlet." },
  { id: 2, letter: "C", name: "Mina Okafor", role: "Art restorer", tone: "violet", statement: "I spent three weeks restoring that canvas. I'd sooner cut off my own hand than harm it." },
  { id: 3, letter: "D", name: "Julian Pryce", role: "Private art dealer", tone: "mint", statement: "I offered to buy it twice. Why steal what I could have bought?" },
];

export const CASE_INFO = {
  id: "lineup-001",
  title: "The Lady with the Lantern",
  setting: "Halvorsen Gallery, winter gala night, 10:52 p.m.",
  summary:
    "During the winter gala, the gallery's prized oil painting vanished from the east salon after a brief power flicker. The empty frame was left hanging on the wall.",
};

export const CLUES: { text: string; kind: string }[] = [
  { kind: "scene", text: "At 10:52 p.m. the east salon lights flickered for ten seconds. When they steadied, the painting was gone and its frame still hung on the wall." },
  { kind: "record", text: "Dominic's patrol log places him in the cellar vaults from 10:40 to 11:00 p.m., two floors below the east salon." },
  { kind: "scene", text: "Whoever took the painting wore gloves. No fingerprints were found on the frame, the wall or the lights panel." },
  { kind: "record", text: "Gala video shows Vera on stage giving her donor speech, without leaving, from 10:45 to 11:05 p.m." },
  { kind: "physical", text: "The canvas was sliced from its stretcher with a single left-handed stroke; the blade scored the wood on one side only." },
  { kind: "motive", text: "Bank records show Dominic, Mina and Julian each carry unpaid debts above $20,000. Vera has none." },
  { kind: "record", text: "The front-door scanner shows Julian's guest pass leaving the building at 10:31 p.m., twenty minutes before the flicker." },
  { kind: "physical", text: "The canvas was lifted using a facing transfer, a technique only a trained restorer would know." },
];

/** Suspects still possible after each clue (what a good player would work out). Drives the mock bots only. */
export const BOT_CANDIDATES: number[][] = [
  [0, 1, 2, 3],
  [0, 2, 3],
  [0, 2, 3],
  [2, 3],
  [2, 3],
  [2, 3],
  [2],
  [2],
];

/** Public at reveal. */
export const SOLUTION = {
  culprit: 2,
  explanation:
    "Dominic's log and Vera's gala video clear them. Julian had already left. Mina is left-handed, in debt, was in the building, and is the only suspect with restoration training.",
  clueNotes: [
    "Scene setter. Fits everyone.",
    "Dominic was in the cellar, so he is cleared.",
    "Gloves. Fits everyone.",
    "Vera was on stage on camera, so she is cleared.",
    "Left-handed cut. Leaves Mina and Julian.",
    "Debts fit Dominic, Mina and Julian. Leaves Mina and Julian.",
    "Julian had left the building, so he is cleared. Only Mina remains.",
    "Facing transfer needs restoration training. Confirms Mina.",
  ],
};

/** A finished round as one player lived it (numbers are internally consistent). */
export const MOCK_RESULT = {
  deposit: 100,
  positions: [
    { suspect: 2, shares: 60, cost: 18.6, firstBuyT: 42 },
    { suspect: 0, shares: 25, cost: 12.8, firstBuyT: 18 },
  ],
  get spent() {
    return this.positions.reduce((a, p) => a + p.cost, 0);
  },
  get cashLeft() {
    return this.deposit - this.spent;
  },
  get payout() {
    return this.cashLeft + this.positions.filter((p) => p.suspect === SOLUTION.culprit).reduce((a, p) => a + p.shares, 0);
  },
  get profit() {
    return this.payout - this.deposit;
  },
};

export const ROUNDS = [
  { id: "live", status: "live" as const, caseTitle: "The Lady with the Lantern", detectives: 14, note: "Clue 4 of 8 just dropped" },
  { id: "next", status: "next" as const, caseTitle: "Case 2 (sealed)", detectives: 6, note: "Starts in 6:00" },
  { id: "done", status: "done" as const, caseTitle: "The Silver Meridian", detectives: 22, note: "Rufus Bell guilty. Final odds 71%" },
];

export const FOLDERS = [
  { id: "lineup-001", title: "The Lady with the Lantern", variant: "Early read", owned: true, entry: "Entered at 31 cents, 0:42 into the round", profit: 28.6 },
  { id: "lineup-003", title: "The Silver Meridian", variant: "Plain file", owned: true, entry: "Entered at 58 cents, 3:20 into the round", profit: 6.1 },
  { id: "lineup-002", title: "The Last Toast", variant: "", owned: false, entry: "", profit: 0 },
  { id: "lineup-004", title: "Case 4 (sealed)", variant: "", owned: false, entry: "", profit: 0 },
];

export const LEADERS = [
  { rank: 1, name: "3vQa…Lm5e", solved: 31, profit: 1240.5, streak: 6 },
  { rank: 2, name: "Hb3d…Tm8w", solved: 28, profit: 1103.2, streak: 3 },
  { rank: 3, name: "9QzL…c1Vn", solved: 27, profit: 998.8, streak: 4 },
  { rank: 4, name: "Df6R…uXa4", solved: 24, profit: 745.0, streak: 1 },
  { rank: 5, name: "mR2s…Wy7P", solved: 22, profit: 702.4, streak: 2 },
  { rank: 6, name: "4tNe…Kj0h", solved: 21, profit: 651.9, streak: 0 },
  { rank: 7, name: "Zp8c…5bGd", solved: 19, profit: 590.1, streak: 2 },
  { rank: 8, name: "Q1vY…eH3m", solved: 18, profit: 512.7, streak: 1 },
  { rank: 9, name: "Ln5x…R9sa", solved: 15, profit: 380.3, streak: 0 },
  { rank: 10, name: "Cw0B…7tUf", solved: 14, profit: 301.6, streak: 5 },
];
export const YOU = { rank: 14, name: "You (7xKp…9fQ2)", solved: 9, profit: 128.4, streak: 2 };
