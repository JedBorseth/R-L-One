import { type Fit, fitOnePage, pageOf, shrinkFloor, wellFilled } from "@/components/pdf/kit/fit";
import { type PageLayout, renderPdf } from "@/components/pdf/kit/layout";
import { BLOCK_TAG, type Carry, itemSplitAt, QuotePdf } from "./quote-pdf";
import type { QuotePdfData } from "./quote-pdf-data";
import { TABLE_SIZE } from "./quote-pdf-layout";

/**
 * How each quote is set, by the page rule for customer documents (components/pdf/kit/fit.ts).
 * A quote prints on one page whenever it can stay readable: at full size when it fits; else
 * with its gaps closed up; else closed up and shrunk just enough, but never so far that its
 * 8.5pt table and address type prints under 6.5pt. A short quote always stays on one page. One
 * that still runs over prints at full size over as many pages as it takes, every page well
 * filled, the table's header on each:
 *
 * 1. the closing (approval, special instructions, closing words and terms) goes over as one
 *    block, when that leaves the items filling the page before it;
 * 2. else an item parts after its price breaks (which never part), the rest of it going over
 *    under its title "(continued)";
 * 3. else the last item goes over with the closing, so the terms never stand alone;
 * 4. else, when an item or the closing is taller than a page by itself, every block may
 *    break anywhere (`loose`): better parted than cut off.
 */

/** The smallest a quote is shrunk to stay on one page: its 8.5pt type at 6.5pt. */
export const MIN_SCALE = shrinkFloor(TABLE_SIZE);
/**
 * A quote with this many table rows or fewer (price breaks, pallet and one-time charges) is
 * always one page, shrunk further if it must be.
 */
export const SHORT_QUOTE_ROWS = 4;

/** How a quote's pages are set. */
export interface QuoteSetting extends Fit {
  /** How it parts when it runs over a page. */
  readonly carry: Carry;
  /** The item that parts after its price breaks, if any. */
  readonly split: number | null;
  /** Every block may break anywhere: the last resort (see the top of this file). */
  readonly loose?: boolean;
}

/** A quote set, with what fitting found. */
export interface QuoteFit extends QuoteSetting {
  /** How full each page is, 0 to 1. */
  readonly fills: ReadonlyArray<number>;
  /** Renders it took to find. */
  readonly tries: number;
}

/** How `data` prints: see the top of this file. */
export const fitQuote = async (data: QuotePdfData): Promise<QuoteFit> => {
  let tries = 0;
  const seen = new Map<string, ReadonlyArray<PageLayout>>();
  const render = async (setting: QuoteSetting) => {
    const key = JSON.stringify(setting);
    const known = seen.get(key);
    if (known) return known;
    tries += 1;
    const { pages } = await renderPdf((onLayout) => (
      <QuotePdf pages={[{ data, ...setting }]} onLayout={onLayout} />
    ));
    seen.set(key, pages);
    return pages;
  };
  const done = (setting: QuoteSetting, pages: ReadonlyArray<PageLayout>): QuoteFit => ({
    ...setting,
    fills: pages.map((p) => Math.round(p.fill * 100) / 100),
    tries,
  });

  // One page: full size, closed up, closed up and shrunk.
  const whole = { carry: "item", split: null } as const;
  const rows = data.items.reduce((n, item) => n + item.rows.length, 0);
  const one = await fitOnePage((fit) => render({ ...fit, ...whole }), {
    floor: MIN_SCALE,
    short: rows <= SHORT_QUOTE_ROWS,
  });
  if (one) {
    const setting = { ...one, ...whole };
    return done(setting, await render(setting));
  }

  // Over pages at full size, its usual spacing first.
  const attempt = async (setting: QuoteSetting) => ({ setting, pages: await render(setting) });
  const spacings = [false, true];
  for (const tight of spacings) {
    // The items fill the page, and the closing goes over as one block.
    const a = await attempt({ scale: 1, tight, carry: "closing", split: null });
    if (wellFilled(a.pages)) return done(a.setting, a.pages);
  }
  const splittable = data.items.filter((item) => itemSplitAt(item) !== null);
  for (const tight of spacings) {
    for (const item of splittable) {
      // An item parts after its price breaks, and the rest of it starts the next page.
      const a = await attempt({ scale: 1, tight, carry: "closing", split: item.key });
      const breaks = pageOf(a.pages, BLOCK_TAG.item(item.key));
      const rest = pageOf(a.pages, BLOCK_TAG.continued(item.key));
      if (wellFilled(a.pages) && breaks >= 0 && rest === breaks + 1) {
        return done(a.setting, a.pages);
      }
    }
  }
  for (const tight of spacings) {
    // The last item goes over with the closing.
    const a = await attempt({ scale: 1, tight, carry: "item", split: null });
    if (!a.pages.some((p) => p.overflow)) return done(a.setting, a.pages);
  }
  // Something is taller than a page however it is set: let every block break.
  const a = await attempt({ scale: 1, tight: false, carry: "closing", split: null, loose: true });
  return done(a.setting, a.pages);
};

/** The settings of each quote, in order, for `QuotePdf`'s `pages`. */
export const fitQuotes = async (
  quotes: ReadonlyArray<QuotePdfData>,
): Promise<
  ReadonlyArray<QuoteSetting & { readonly data: QuotePdfData; readonly fit: QuoteFit }>
> => {
  const out = [];
  // One at a time: each fit renders several times, and renders share react-pdf's font cache.
  for (const data of quotes) {
    const fit = await fitQuote(data);
    const { fills: _, tries: __, ...setting } = fit;
    out.push({ ...setting, data, fit });
  }
  return out;
};
