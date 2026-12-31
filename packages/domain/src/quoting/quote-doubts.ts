import type { QuoteTypeId } from "../Quote.ts";
import { quoteBoards } from "./quote-boards.ts";
import type { BaseInputs } from "./types.ts";

/** "Chipboard", "40pt", "24 pt chip": words for a solid board, which has no flute. */
const CHIPBOARD = /\bchip\s?board\b|\b\d{2,3}\s?pt\b/i;

/**
 * A quote whose title says chipboard while everything it is cut from is corrugated: most likely a
 * board misread from an old letter, and it would be bought and made in the wrong material. A
 * quote with any other board line of its own words is left alone, as one of them may be the chip.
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

/** The words above for the staff who can put it right. */
export const CHIPBOARD_DOUBT =
  "The title says chipboard, but the quote is priced on corrugated board. Check the board before it is sent or converted.";

/** A quoted step nobody named, so nothing says which machine it is for ("Step 2"). */
export const isNamelessStep = (label: string): boolean => /^Step \d+$/.test(label.trim());
