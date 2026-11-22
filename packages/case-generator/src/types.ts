/** Case format v1 (docs/phase-02). Mirrors case.schema.json. */
export const THEMES = ['heist', 'poisoning', 'missing_painting', 'locked_room', 'sabotage', 'forgery'] as const;
export const KINDS = ['testimony', 'physical', 'record', 'motive', 'timeline', 'context'] as const;
export const DIFFICULTIES = ['easy', 'medium', 'hard'] as const;
export type Theme = (typeof THEMES)[number];
export type Kind = (typeof KINDS)[number];
export type Difficulty = (typeof DIFFICULTIES)[number];
export type CaseStatus = 'draft' | 'solved' | 'approved';

export interface Rule {
  attr: string;
  equals: boolean;
}
export interface Suspect {
  id: number;
  name: string;
  role: string;
  portrait_prompt?: string;
  portrait: string | null;
  opening_statement: string;
  attributes: Record<string, boolean>;
}
export interface Clue {
  index: number;
  kind: Kind;
  text: string;
  rule: Rule | null;
}
export interface CaseFile {
  schema_version: 1;
  case_id: string;
  title: string;
  theme: Theme;
  difficulty: Difficulty;
  setting: string;
  crime: { summary: string; time: string; location: string };
  suspects: Suspect[];
  clues: Clue[];
  culprit: number;
  solution: { explanation: string; clue_notes: string[] };
  meta: {
    author: string;
    status: CaseStatus;
    reviewed_by: string | null;
    /** sha256 of the case content at the moment it was approved. Any later edit voids the approval. */
    reviewed_hash?: string | null;
  };
}
