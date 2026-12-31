import * as Schema from "effect/Schema";

/**
 * What an item made here has no record of, which its job sheet and its board need. Items brought
 * over from the old system lack it most: a partition came without its pieces, and a box can have
 * no blank. Nothing is worked out from what is missing: the order line, Board decisions, Board to
 * order and the job sheet say so instead (docs/departures.md, "An item with no blank or no pieces
 * says so"). A kit and a bought-in item have none.
 *
 * - `pieces`: a partition with no piece list, so neither its drawing nor its sheets are known;
 * - `blank`: no blank size (not said of a partition with no pieces, nor of hand work);
 * - `board`: no stock sheet and no board grade (nor of hand work);
 * - `route`: no operations, so its job has nothing to plan or book.
 */
export const itemGaps = ["pieces", "blank", "board", "route"] as const;
export const ItemGap = Schema.Literals(itemGaps);
export type ItemGap = typeof ItemGap.Type;

/** What a document and a screen say when the figure is missing. */
export const NO_PIECES_TEXT = "This partition has no pieces on file";
export const NO_BLANK_TEXT = "No blank on file";

const GAP_TEXT: Record<ItemGap, string> = {
  pieces: "its pieces, cells and slots",
  blank: "a blank size",
  board: "a board",
  route: "a route",
};

/** "a blank size, a board and a route": what is missing, in words. */
export const itemGapsText = (gaps: ReadonlyArray<ItemGap>): string => {
  const words = itemGaps.filter((g) => gaps.includes(g)).map((g) => GAP_TEXT[g]);
  return words.length < 2
    ? (words[0] ?? "")
    : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
};
