"use client";

import { createContext, useContext } from "react";
import { CASE_INFO, CLUES, SUSPECTS, type MockSuspect } from "./mock-data";

/** What the screen shows about the case. The prototype supplies mock text; a live round supplies the public card. */
export interface CaseView {
  title: string;
  setting: string;
  suspects: MockSuspect[];
  /** Text of each clue, indexed by release order. `kind` is only known for the mock case. */
  clues: { text: string; kind?: string }[];
}

export const MOCK_CASE: CaseView = { title: CASE_INFO.title, setting: CASE_INFO.setting, suspects: SUSPECTS, clues: CLUES };

const Ctx = createContext<CaseView>(MOCK_CASE);
export const CaseProvider = Ctx.Provider;
export const useCase = () => useContext(Ctx);

const TONES: MockSuspect["tone"][] = ["tungsten", "ice", "violet", "mint"];
const LETTERS: MockSuspect["letter"][] = ["A", "B", "C", "D"];

/** Builds the suspect list for a live round, in display order (slot 0 first). Letters and colours go by slot. */
export function suspectsInOrder(
  cards: { id: number; name: string; role: string; opening_statement: string }[],
  order: readonly number[],
): MockSuspect[] {
  return order.map((id, slot) => {
    const c = cards.find((x) => x.id === id);
    if (!c) throw new Error(`the case card has no suspect ${id}`);
    return { id: slot, letter: LETTERS[slot]!, name: c.name, role: c.role, statement: c.opening_statement, tone: TONES[slot]! };
  });
}
