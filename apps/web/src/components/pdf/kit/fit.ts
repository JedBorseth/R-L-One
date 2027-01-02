import type { ReactElement } from "react";
import { type OnLayout, type PageLayout, pdfTag, type Rendered, renderPdf } from "./layout";

/**
 * The page rule for customer documents (the owner, 2026-12-29), and the searches that apply it.
 *
 * 1. Full size on one page, when it fits.
 * 2. Else take in the slack (gaps between sections, row padding), type still full size.
 * 3. Else shrink, as little as it takes, down to a floor where the smallest body text stays
 *    at least `READABLE_PT` and never below `MIN_SCALE` (`shrinkFloor`).
 * 4. A short document (a few items) is always one page: it may shrink past that floor, down
 *    to `SHORT_FLOOR`.
 * 5. Else full size over several pages, every page well filled (`wellFilled`), and what may not
 *    break never broken. How a document parts is its own business: `fitTable` (fit-table.ts) for
 *    a table of lines, quote-pdf-fit.ts for a quote.
 *
 * Floor paperwork (trip sheets, dockets, labels, tags) is always one page: `fitAlwaysOnePage`.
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
const SHORT_FLOOR = 0.5;
/** How full every page but the last of a document over several pages must be. */
const MIN_FILL = 2 / 3;
/** How full the last page must be: what goes over is never a scrap. */
const MIN_LAST_FILL = 1 / 4;

/**
 * The smallest scale at which body text set at `smallestPt` (at full size) still prints at
 * `READABLE_PT`, never below `MIN_SCALE`; rounded up to the hundredth.
 */
export const shrinkFloor = (smallestPt: number) =>
  Math.max(MIN_SCALE, Math.ceil((READABLE_PT / smallestPt) * 100) / 100);

type Pages = ReadonlyArray<PageLayout>;

/** One page, and nothing ran off it. */
export const isOnePage = (pages: Pages) => pages.length === 1 && !overflows(pages);

export const overflows = (pages: Pages) => pages.some((p) => p.overflow);

/** Every page but the last at least `MIN_FILL` full, the last more than a scrap, no overflow. */
export const wellFilled = (pages: Pages) =>
  pages.every(
    (p, i) => !p.overflow && p.fill >= (i === pages.length - 1 ? MIN_LAST_FILL : MIN_FILL),
  );

/** The page a block tagged `tag` (`pdfTag`) landed on, or -1. */
export const pageOf = (pages: Pages, tag: string) => pages.findIndex((p) => p.tags.has(tag));

/** The largest scale in [lo, hi), to the hundredth, at which `fits`; null when not even `lo` does. */
const largestScale = async (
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
  pagesAt: (fit: Fit) => Promise<Pages>,
  /** `shrinkFloor` of the document's smallest body text, and whether it is a short document. */
  { floor, short = false }: { readonly floor: number; readonly short?: boolean },
): Promise<Fit | null> => {
  const fits = async (fit: Fit) => isOnePage(await pagesAt(fit));
  if (await fits(FULL_SIZE)) return FULL_SIZE;
  const tight = { scale: 1, tight: true };
  if (await fits(tight)) return tight;
  const shrunk = (scale: number) => fits({ scale, tight: true });
  const scale =
    (await largestScale(floor, 1, shrunk)) ??
    (short ? await largestScale(SHORT_FLOOR, floor, shrunk) : null);
  return scale === null ? null : { scale, tight: true };
};

/**
 * Floor paperwork prints on one page, always (the owner, 2026-12-29): past the readable floor if
 * it must, down to `floor`, where nothing smaller could be read at all.
 */
export const fitAlwaysOnePage = async (
  pagesAt: (fit: Fit) => Promise<Pages>,
  floor = 0.2,
): Promise<Fit> => (await fitOnePage(pagesAt, { floor })) ?? { scale: floor, tight: true };

/** A fitted document: how it is set, how full each page came out, and the renders it took to find. */
export type Fitted<F> = F & { readonly fills: ReadonlyArray<number>; readonly tries: number };

/** One document being fitted: `pages` renders it so (once for each fit), `done` is the answer. */
export interface Trial<F> {
  readonly pages: (fit: F) => Promise<Pages>;
  readonly done: (fit: F) => Promise<Fitted<F>>;
}

const fitted = <F>(fit: F, pages: Pages, tries: number): Fitted<F> => ({
  ...fit,
  fills: pages.map((p) => Math.round(p.fill * 100) / 100),
  tries,
});

const trial = <F>(render: (fit: F) => Promise<Rendered>) => {
  const seen = new Map<string, Rendered>();
  const rendered = async (fit: F) => {
    const key = JSON.stringify({ ...fit, fills: undefined, tries: undefined });
    const made = seen.get(key) ?? (await render(fit));
    seen.set(key, made);
    return made;
  };
  const pages = async (fit: F) => (await rendered(fit)).pages;
  const done = async (fit: F) => {
    const laid = await pages(fit);
    return fitted(fit, laid, seen.size);
  };
  return { pages, done, rendered };
};

/** One document of a PDF and how it is set. */
export interface Fitting<D, F> {
  readonly doc: D;
  readonly fit: F;
}

/** `documentStart(index)`: spread it on the first block of each document `fitDocuments` tries at `full`. */
export const documentStart = (index: number) => pdfTag(`document:${index}`);

/** The pages of several documents, each starting a page with `documentStart`, document by document. */
export const pagesByDocument = (pages: Pages, count: number): ReadonlyArray<Pages> => {
  const starts = Array.from({ length: count }, (_, i) => pageOf(pages, `document:${i}`));
  return starts.map((start, i) => pages.slice(start, starts[i + 1]));
};

/**
 * `docs` as one PDF, each from a new page, each set as `fitOne` finds; null when there are none.
 * With `full`, which most of them fit at, all are first rendered so at once, and only those that
 * ran over are fitted.
 */
export const fitDocuments = async <D, F>(
  docs: ReadonlyArray<D>,
  document: (pages: ReadonlyArray<Fitting<D, F>>, onLayout: OnLayout) => ReactElement,
  fitOne: (trial: Trial<F>, doc: D) => Promise<Fitted<F>>,
  full?: F,
): Promise<(Rendered & { readonly fits: ReadonlyArray<Fitted<F>> }) | null> => {
  if (docs.length === 0) return null;
  const render = (pages: ReadonlyArray<Fitting<D, F>>) =>
    renderPdf((onLayout) => document(pages, onLayout));
  const fits: Array<Fitted<F>> = [];
  if (full !== undefined) {
    const made = await render(docs.map((doc) => ({ doc, fit: full })));
    for (const [i, pages] of pagesByDocument(made.pages, docs.length).entries())
      if (isOnePage(pages)) fits[i] = fitted(full, pages, 1);
    if (Object.keys(fits).length === docs.length) return { ...made, fits };
  }
  const pages: Array<Fitting<D, F>> = [];
  // One at a time: each fit renders several times, and renders share react-pdf's font cache.
  for (const [i, doc] of docs.entries()) {
    const one = trial<F>((fit) => render([{ doc, fit }]));
    const fit = fits[i] ?? (await fitOne(one, doc));
    if (docs.length === 1) return { ...(await one.rendered(fit)), fits: [fit] };
    fits[i] = fit;
    pages.push({ doc, fit });
  }
  return { ...(await render(pages)), fits };
};
