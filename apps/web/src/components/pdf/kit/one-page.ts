import { type Fit, FULL_SIZE, isOnePage, largestScale, READABLE_PT } from "./fit";
import type { PageLayout } from "./layout";

/**
 * The page rule for floor paperwork (the owner, 2026-12-29): trip, pick, drop and collection
 * sheets, dockets, labels and tags print on one page, always.
 *
 * 1. Full size, when it fits.
 * 2. Else take in the slack (gaps between sections, row padding), type still full size.
 * 3. Else shrink as little as it takes. Nothing goes over to a second page, so a very long
 *    sheet shrinks past the readable floor of customer documents (fit.ts `shrinkFloor`); the
 *    result says so (`readable`), for a script or a test to flag.
 *
 * `pagesAt` renders the document at a fit, free to run onto more pages.
 */

/** The smallest a floor sheet is ever drawn: past this nothing on it can be read. */
export const LAST_RESORT_SCALE = 0.2;

/** How a one-page sheet was set, and whether its smallest text is still readable. */
export interface OnePageFit extends Fit {
  /** The smallest text, at `smallestPt` full size, prints at `READABLE_PT` or more. */
  readonly readable: boolean;
}

export const fitAlwaysOnePage = async (
  pagesAt: (fit: Fit) => Promise<ReadonlyArray<PageLayout>>,
  /** The sheet's smallest body text at full size, in points. */
  smallestPt: number,
): Promise<OnePageFit> => {
  const fits = async (fit: Fit) => isOnePage(await pagesAt(fit));
  const done = (fit: Fit): OnePageFit => ({
    ...fit,
    readable: smallestPt * fit.scale >= READABLE_PT,
  });
  if (await fits(FULL_SIZE)) return done(FULL_SIZE);
  const tight = { scale: 1, tight: true };
  if (await fits(tight)) return done(tight);
  const scale = await largestScale(LAST_RESORT_SCALE, 1, (s) => fits({ scale: s, tight: true }));
  return done({ scale: scale ?? LAST_RESORT_SCALE, tight: true });
};
