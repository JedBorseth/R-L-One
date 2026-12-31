import { type Fit, FULL_SIZE, fitOnePage, wellFilled } from "./fit";
import type { PageLayout } from "./layout";

/**
 * The page rule (fit.ts) for a document that is a table of rows followed by a closing block
 * (the totals, notes and footer of an invoice, an acknowledgement or a purchase order):
 *
 * 1–4. One page if the rule allows it (`fitOnePage`).
 * 5. Else full size over several pages. The table's heading repeats on each page and a row
 *    never parts (the document's business), and the last `carry` rows travel with the closing,
 *    so the last page never holds the totals alone. The first carry that leaves every page
 *    well filled wins (`wellFilled`); else the first that runs nothing off a page; else the
 *    closing may break anywhere (`loose`), better parted than cut off.
 *    Closed up (type still full size) when that saves a page and still fills them well.
 */

/** How a table document is set. */
export interface TableFit extends Fit {
  /** How many of the last rows go with the closing, on whatever page it lands. */
  readonly carry: number;
  /** The closing may break across pages: only when it is taller than a page by itself. */
  readonly loose: boolean;
}

/** Full size, `carry` rows with the closing. */
export const fullTable = (carry: number): TableFit => ({ ...FULL_SIZE, carry, loose: false });

/** A fitted table document, with how full each page came out. */
export interface TableFitResult extends TableFit {
  readonly fills: ReadonlyArray<number>;
}

export const fitTable = async (
  /** Renders the document so, free to run onto more pages. */
  render: (fit: TableFit) => Promise<ReadonlyArray<PageLayout>>,
  options: {
    /** `shrinkFloor` of the document's smallest body text. */
    readonly floor: number;
    /** A short document: always one page. */
    readonly short: boolean;
    /** The rows to carry, in the order to try them; the first is the usual. */
    readonly carries: ReadonlyArray<number>;
  },
): Promise<TableFitResult> => {
  const seen = new Map<string, ReadonlyArray<PageLayout>>();
  const pages = async (fit: TableFit) => {
    const key = JSON.stringify(fit);
    const known = seen.get(key);
    if (known) return known;
    const laid = await render(fit);
    seen.set(key, laid);
    return laid;
  };
  const done = async (fit: TableFit): Promise<TableFitResult> => ({
    ...fit,
    fills: (await pages(fit)).map((p) => Math.round(p.fill * 100) / 100),
  });
  const usual = options.carries[0] ?? 0;
  const one = await fitOnePage((fit) => pages({ ...fit, carry: usual, loose: false }), options);
  if (one) return done({ ...one, carry: usual, loose: false });
  /** The first carry that fills its pages well with the slack taken in, on fewer than `than`. */
  const closedUp = async (than: number): Promise<TableFit | null> => {
    for (const carry of options.carries) {
      const fit = { ...fullTable(carry), tight: true };
      const laid = await pages(fit);
      if (laid.length < than && wellFilled(laid)) return fit;
    }
    return null;
  };
  let whole: TableFit | null = null;
  for (const carry of options.carries) {
    const fit = fullTable(carry);
    const laid = await pages(fit);
    if (wellFilled(laid)) return done((await closedUp(laid.length)) ?? fit);
    if (whole === null && !laid.some((p) => p.overflow)) whole = fit;
  }
  return done(whole ?? { ...fullTable(0), loose: true });
};
