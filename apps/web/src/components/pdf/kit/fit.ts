import type { PageLayout } from "./layout";

/**
 * The page rule for customer documents (the owner, 2026-12-29), and the searches that apply it.
 *
 * 1. Full size on one page, when it fits.
 * 2. Else take in the slack (gaps between sections, row padding), type still full size.
 * 3. Else shrink, as little as it takes, down to a floor where the smallest body text stays
 *    at least `READABLE_PT` and never below `MIN_SCALE` (`shrinkFloor`).
 * 4. A short document (a few items) is always one page: it may shrink past that floor, down
 *    to `SHORT_FLOOR`.
 * 5. Else full size over several pages: every page but the last at least `MIN_FILL` full
 *    (`wellFilled`), and what may not break never broken. How a document parts across pages
 *    is its own business (the quote's is in quote-pdf-fit.tsx); `wellFilled` and `pageOf`
 *    judge the result.
 *
 * react-pdf can't say how tall a document would be without setting it, so every step renders
 * and reads the pages (layout.ts).
 */

/** How a document is set to fit. */
export interface Fit {
  /** Every size multiplied by this; 1 is full size. */
  readonly scale: number;
  /** The slack between sections and in the rows taken in, type left at full size. */
  readonly tight: boolean;
}

export const FULL_SIZE: Fit = { scale: 1, tight: false };

/** The smallest a body text may print, in points. */
export const READABLE_PT = 6.5;
/** The smallest scale a one-page shrink goes to (the owner's 70%). */
export const MIN_SCALE = 0.7;
/** How far a short document may shrink to stay on one page. */
export const SHORT_FLOOR = 0.5;
/** How full every page but the last of a document over several pages must be. */
export const MIN_FILL = 2 / 3;
/** How full the last page must be: what goes over is never a scrap. */
export const MIN_LAST_FILL = 1 / 4;

/**
 * The smallest scale at which body text set at `smallestPt` (at full size) still prints at
 * `READABLE_PT`, never below `MIN_SCALE`; rounded up to the hundredth.
 */
export const shrinkFloor = (smallestPt: number) =>
  Math.max(MIN_SCALE, Math.ceil((READABLE_PT / smallestPt) * 100) / 100);

/** One page, and nothing ran off it. */
export const isOnePage = (pages: ReadonlyArray<PageLayout>) =>
  pages.length === 1 && !pages.some((p) => p.overflow);

/** Every page but the last at least `MIN_FILL` full, the last more than a scrap, no overflow. */
export const wellFilled = (pages: ReadonlyArray<PageLayout>) =>
  pages.every(
    (p, i) => !p.overflow && p.fill >= (i === pages.length - 1 ? MIN_LAST_FILL : MIN_FILL),
  );

/** The page a block tagged `tag` (`pdfTag`) landed on, or -1. */
export const pageOf = (pages: ReadonlyArray<PageLayout>, tag: string) =>
  pages.findIndex((p) => p.tags.has(tag));

/**
 * The largest scale in [lo, hi), to the hundredth, at which `fits`; null when it doesn't fit
 * even at `lo`.
 */
export const largestScale = async (
  lo: number,
  hi: number,
  fits: (scale: number) => Promise<boolean>,
): Promise<number | null> => {
  let a = Math.round(lo * 100);
  let b = Math.round(hi * 100);
  if (!(await fits(a / 100))) return null;
  while (b - a > 1) {
    const mid = Math.floor((a + b) / 2);
    if (await fits(mid / 100)) a = mid;
    else b = mid;
  }
  return a / 100;
};

/**
 * Steps 1 to 4: the least change that sets a document on one page, or null when it takes more
 * than the rule allows. `pagesAt` renders the document so, free to run onto more pages.
 */
export const fitOnePage = async (
  pagesAt: (fit: Fit) => Promise<ReadonlyArray<PageLayout>>,
  options: {
    /** `shrinkFloor` of the document's smallest body text. */
    readonly floor: number;
    /** A short document: may shrink to `SHORT_FLOOR` to stay on one page. */
    readonly short: boolean;
  },
): Promise<Fit | null> => {
  const fits = async (fit: Fit) => isOnePage(await pagesAt(fit));
  if (await fits(FULL_SIZE)) return FULL_SIZE;
  const tight = { scale: 1, tight: true };
  if (await fits(tight)) return tight;
  const shrunk = (scale: number) => fits({ scale, tight: true });
  const scale =
    (await largestScale(options.floor, 1, shrunk)) ??
    (options.short ? await largestScale(SHORT_FLOOR, options.floor, shrunk) : null);
  return scale === null ? null : { scale, tight: true };
};
