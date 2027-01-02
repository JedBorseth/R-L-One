import type { QuoteTypeId } from "../Quote.ts";
import { quoteBoards } from "./quote-boards.ts";
import type { BaseInputs } from "./types.ts";

/** "Chipboard", "40pt", "24 pt chip": words for a solid board, which has no flute. */
const CHIPBOARD = /\bchip\s?board\b|\b\d{2,3}\s?pt\b/i;

/**
 * Most likely a board misread from an old letter, which would be made in the wrong material. A
 * quote with any board line of its own words is left alone: one of them may be the chip.
 */
export const saysChipboardButCorrugated = (
  title: string,
  type: QuoteTypeId,
  inputs: BaseInputs,
): boolean => {
  if (!CHIPBOARD.test(title)) return false;
  const boards = quoteBoards(type, inputs);
  return boards.length > 0 && boards.every((b) => (b.board.flute ?? "") !== "");
};

export const CHIPBOARD_DOUBT =
  "The title says chipboard, but the quote is priced on corrugated board. Check the board before it is sent or converted.";

/** Nothing says which machine such a step is for ("Step 2"). */
export const isNamelessStep = (label: string): boolean => /^Step \d+$/.test(label.trim());
