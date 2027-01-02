import type {
  ConversionBoard,
  ConversionInnerBoard,
  ConversionPiece,
  ConversionPricedBy,
  QuoteConversionPreview,
} from "@rl-one/domain";

/**
 * The board an item is set up with beside the one its quote priced, for converting a quote and for
 * rebuilding an item from one (docs/quoting.md, "The item's board"). Nothing is bought from a supplier, or in a grade, that
 * was not the one priced without somebody being told.
 */

/** Who the quantity was priced on; undefined when the quote priced no supplier's board. */
export const pricedFor = (
  pricedBy: ReadonlyArray<ConversionPricedBy>,
  seq: number | undefined,
): ConversionPricedBy | undefined => pricedBy.find((p) => p.seq === seq) ?? pricedBy[0];

/** What is different about `board` from what was quoted; null when nothing is. */
export const boardDifference = (
  board: ConversionBoard | null,
  quote: {
    /** The quote's board, in words. */
    readonly label: string | null;
    readonly matches: boolean;
    readonly priced: ConversionPricedBy | undefined;
  },
): string | null => {
  if (board === null) return null;
  if (!quote.matches)
    return quote.label === null
      ? null
      : `This isn't the board quoted, which was ${quote.label}. The price was worked out on that one.`;
  const { priced } = quote;
  // Sheets on hand are cut, not bought for the job.
  if (board.kind === "stock" || priced === undefined || priced.supplierCode === board.supplierCode)
    return null;
  const from = board.supplierName ?? "another supplier";
  return priced.supplierCode === null
    ? `The quote was priced on ${priced.supplier}'s price list, which goes with no supplier in RL One (Setup › Board prices). This buys from ${from}: if that is another company, pick the right one or check its price.`
    : `The quote was priced on ${priced.supplier}, and this buys from ${from}: pick ${priced.supplier}'s board if it is listed, or check ${from}'s price.`;
};

/** A test for boards in a list of matches (a piece's or the inner sleeve's). */
export const matchOf =
  (refs: ConversionPiece["matchingBoards"]) =>
  (b: ConversionBoard): boolean =>
    refs.some((r) => r.kind === b.kind && r.id === b.id);

/** The item can't be made without a board: the quote priced one, or its roll has a grade. */
export const needsBoard = (
  about: Pick<QuoteConversionPreview, "boardRequired" | "rollGrade" | "suggestedBoard">,
): boolean => about.boardRequired || (about.rollGrade !== null && about.suggestedBoard !== null);

/** `boardDifference` from a board quoted, which `matches` tells whether the one picked is. */
const differenceFrom = (
  quoted: Pick<ConversionPiece, "boardLabel" | "pricedBy">,
  matches: (board: ConversionBoard) => boolean,
  board: ConversionBoard | null,
  seq: number | undefined,
) =>
  boardDifference(board, {
    label: quoted.boardLabel,
    matches: board === null || matches(board),
    priced: pricedFor(quoted.pricedBy, seq),
  });

/**
 * `boardDifference` for the item's own board, a piece's and the inner sleeve's. `seq` is the
 * quantity ordered; without one, the first quantity says who was priced.
 */
export const itemBoardDifference = (
  about: Pick<
    QuoteConversionPreview,
    "boardRequired" | "rollGrade" | "suggestedBoard" | "boardLabel" | "pricedBy"
  >,
  board: ConversionBoard | null,
  seq?: number,
) => differenceFrom(about, (b) => !needsBoard(about) || b.matches, board, seq);

export const pieceBoardDifference = (
  piece: Pick<ConversionPiece, "boardRequired" | "boardLabel" | "matchingBoards" | "pricedBy">,
  board: ConversionBoard | null,
  seq?: number,
) =>
  differenceFrom(
    piece,
    (b) => !piece.boardRequired || matchOf(piece.matchingBoards)(b),
    board,
    seq,
  );

export const innerBoardDifference = (
  inner: Pick<ConversionInnerBoard, "boardLabel" | "matchingBoards" | "pricedBy">,
  board: ConversionBoard | null,
  seq?: number,
) => differenceFrom(inner, matchOf(inner.matchingBoards), board, seq);

/** " Priced on ZZ Paper.", after the quoted board's name. */
export const pricedOnText = (priced: ConversionPricedBy | undefined) =>
  priced === undefined ? "" : ` Priced on ${priced.supplier.replace(/\.$/, "")}.`;
