import {
  type Fit,
  type Fitted,
  FULL_SIZE,
  fitOnePage,
  overflows,
  type Trial,
  wellFilled,
} from "./fit";
import type { PageLayout } from "./layout";

/** How a table of lines with a closing block under it (totals, notes, signatures) is set. */
export interface TableFit extends Fit {
  /** Full size over several pages, not one. */
  readonly paged: boolean;
  /** How many of the last lines go with the closing, on whatever page it lands. */
  readonly carry: number;
  /** The closing may break across pages: only when it is taller than a page by itself. */
  readonly loose: boolean;
}

/** Full size on one page, `carry` lines with the closing. */
export const fullTable = (carry: number): TableFit => ({
  ...FULL_SIZE,
  paged: false,
  carry,
  loose: false,
});

interface Tried {
  readonly fit: TableFit;
  readonly pages: ReadonlyArray<PageLayout>;
}

/** The first try that runs nothing off a page; else the closing may break: better than cut off. */
const firstWhole = (tried: ReadonlyArray<Tried>, carry: number): TableFit =>
  tried.find((t) => !overflows(t.pages))?.fit ?? { ...fullTable(carry), paged: true, loose: true };

/**
 * The page rule (fit.ts) for a table of lines. Over several pages the table's heading repeats on
 * each and a line never parts (the document's business), and the last `carry` lines go with the
 * closing, so the last page never holds the totals alone: the first of `carries` that leaves every
 * page well filled, else what `otherwise` picks.
 */
export const fitTable = async (
  { pages, done }: Trial<TableFit>,
  {
    floor,
    short,
    carries,
    closeUp = false,
    otherwise = (tried) => firstWhole(tried, 0),
  }: {
    readonly floor: number;
    readonly short: boolean;
    readonly carries: ReadonlyArray<number>;
    /** Takes in the slack (type at full size) when that saves a page and still fills them well. */
    readonly closeUp?: boolean;
    readonly otherwise?: (tried: ReadonlyArray<Tried>) => TableFit;
  },
): Promise<Fitted<TableFit>> => {
  const usual = fullTable(carries[0] ?? 0);
  const one = await fitOnePage((fit) => pages({ ...usual, ...fit }), { floor, short });
  if (one) return done({ ...usual, ...one });
  const tried: Array<Tried> = [];
  const firstFilled = async (tight: boolean, fewerThan = Number.POSITIVE_INFINITY) => {
    for (const carry of carries) {
      const fit = { ...fullTable(carry), paged: true, tight };
      const laid = await pages(fit);
      if (laid.length < fewerThan && wellFilled(laid)) return { fit, pages: laid };
      tried.push({ fit, pages: laid });
    }
    return null;
  };
  const filled = await firstFilled(false);
  if (filled === null) return done(otherwise(tried));
  const closer = closeUp ? await firstFilled(true, filled.pages.length) : null;
  return done((closer ?? filled).fit);
};

/** `fitTable` for a purchase order or a price letter of `lines` lines. */
export const fitLines = (trial: Trial<TableFit>, lines: number, floor: number) => {
  const carries = [3, 4, 5, 6, 2, 1].filter((c) => c <= lines);
  return fitTable(trial, {
    floor,
    short: lines <= 10,
    carries: carries.length > 0 ? carries : [0],
    otherwise: (tried) => firstWhole(tried, Math.min(3, lines)),
  });
};
