import type { CalcResult, OverLayout, QuoteEngine, QuotingContext } from "./types.ts";

/**
 * A number a sheet typed above what the layout can hold (docs/surprising-numbers.md): 40 partitions
 * off a sheet that gives 3 makes a job 13 times short of board. One rule for every quote type and
 * for an item: the box says what the layout fits, and keeping the number is asked about, on the
 * quote and again when it is converted.
 */

/** Sizes on file are rounded to the sixteenth, so a sheet that close still holds its pieces. */
export const SHEET_SLACK_IN = 1 / 16;

const along = (span: number, piece: number) =>
  piece > 0 && span > 0 ? Math.floor((span + SHEET_SLACK_IN) / piece + 1e-9) : 0;

interface Size {
  readonly w: number;
  readonly l: number;
}

/** The most pieces in rows on a sheet, whichever way round gives more, side by side with no trim. */
export const mostInRows = (piece: Size, sheet: Size): number =>
  Math.max(
    along(sheet.w, piece.w) * along(sheet.l, piece.l),
    along(sheet.w, piece.l) * along(sheet.l, piece.w),
  );

/**
 * `typed` as over what the layout `fits`; none when it fits, or nobody can say. One a sheet is no
 * number anybody typed: a blank too big for its sheet is warned of as that.
 */
export const overLayout = (
  key: string,
  what: string,
  typed: number,
  fits: number | null,
): ReadonlyArray<OverLayout> =>
  fits !== null && typed > 1 && typed > fits ? [{ key, what, typed, fits }] : [];

/** `mostInRows`, or null when a size is missing. */
export const fitsInRows = (piece: Size, sheet: Size): number | null =>
  piece.w > 0 && piece.l > 0 && sheet.w > 0 && sheet.l > 0 ? mostInRows(piece, sheet) : null;

/** An engine whose result says which numbers a sheet were typed above their layout. */
export const withOverLayout = <I extends Parameters<QuoteEngine["calc"]>[0]>(
  engine: QuoteEngine<I>,
  over: (inputs: I, ctx: QuotingContext) => ReadonlyArray<OverLayout>,
): QuoteEngine<I> => ({
  ...engine,
  calc: (inputs, ctx) => {
    const result = engine.calc(inputs, ctx);
    const found = over(inputs, ctx);
    return found.length === 0 ? result : { ...result, overLayout: found };
  },
});

const count = (n: number) => n.toLocaleString("en-CA");

/** What the box says: "The layout fits 3 a sheet". */
export const layoutFitsText = (over: Pick<OverLayout, "fits">): string =>
  over.fits > 0 ? `The layout fits ${count(over.fits)} a sheet` : "None fit on this sheet";

/** What is asked before it is kept. */
export const overLayoutDoubt = (over: OverLayout): string =>
  over.fits > 0
    ? `${count(over.typed)} ${over.what} a sheet is more than the layout fits, ${count(over.fits)}: the job would run short of sheets.`
    : `${count(over.typed)} ${over.what} a sheet, but none fit on that sheet.`;

/** Those of `after` that were not there `before`: what somebody kept is not asked about again. */
export const newlyOver = (
  before: ReadonlyArray<OverLayout>,
  after: ReadonlyArray<OverLayout>,
): ReadonlyArray<OverLayout> =>
  after.filter(
    (o) =>
      !before.some(
        (b) =>
          b.key === o.key && b.process === o.process && b.typed === o.typed && b.fits === o.fits,
      ),
  );

/** What a stored result says; results saved before this rule say nothing. */
export const storedOverLayout = (results: unknown): ReadonlyArray<OverLayout> => {
  const found = (results as Partial<CalcResult> | null)?.overLayout;
  return Array.isArray(found) ? found : [];
};
