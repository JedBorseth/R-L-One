import {
  type Fit,
  type Fitted,
  fitOnePage,
  overflows,
  pageOf,
  shrinkFloor,
  type Trial,
  wellFilled,
} from "@/components/pdf/kit/fit";
import type { PdfItem, QuotePdfData } from "./quote-pdf-data";
import { TABLE_SIZE } from "./quote-pdf-layout";

/** The smallest a quote is shrunk to stay on one page: its 8.5pt type at 6.5pt. */
const MIN_SCALE = shrinkFloor(TABLE_SIZE);
/**
 * A quote with this many table rows or fewer (price breaks, pallet and one-time charges) is
 * always one page, shrunk further if it must be.
 */
const SHORT_QUOTE_ROWS = 4;

/** How a quote's pages are set. */
export interface QuoteSetting extends Fit {
  /**
   * When it runs over a page: `item`, its last item goes over with the closing, so the terms
   * never stand alone; `closing`, the closing (approval, special instructions, closing words and
   * terms) goes over by itself as one block, the items filling the page before it.
   */
  readonly carry: "item" | "closing";
  /**
   * The key of an item whose rows may part between its price breaks and its other rows, the
   * rest going over to the next page under the item's ref and title "(continued)".
   */
  readonly split: number | null;
  /** The last resort: every block may break anywhere, so nothing runs off the page. */
  readonly loose?: boolean;
}

/** The `pdfTag` on a block, to find it among react-pdf's laid-out pages. */
export const itemTag = (key: number, continued = false) =>
  `item:${key}${continued ? ":continued" : ""}`;

/**
 * Where an item's rows may part across a page: after its price breaks, which never part, when
 * at least two rows stay on each side (a pallet price and its counts are one row). Null when
 * they can't.
 */
export const itemSplitAt = (item: PdfItem): number | null => {
  const at = item.rows.findIndex((row) => row.kind !== "break");
  if (at < 2) return null;
  const after = item.rows.slice(at).filter((row) => row.kind !== "palletCounts").length;
  return after >= 2 ? at : null;
};

/**
 * How each quote is set, by the page rule for customer documents (components/pdf/kit/fit.ts).
 * One that runs over a page prints at full size over as many as it takes, every page well
 * filled, the table's header on each:
 *
 * 1. the closing goes over as one block, when that leaves the items filling the page before it;
 * 2. else an item parts after its price breaks (which never part);
 * 3. else the last item goes over with the closing, so the terms never stand alone;
 * 4. else, when an item or the closing is taller than a page by itself, every block may
 *    break anywhere: better parted than cut off.
 */
export const fitQuote = async (
  { pages, done }: Trial<QuoteSetting>,
  { items }: QuotePdfData,
): Promise<Fitted<QuoteSetting>> => {
  const whole = { carry: "item", split: null } as const;
  const one = await fitOnePage((fit) => pages({ ...fit, ...whole }), {
    floor: MIN_SCALE,
    short: items.reduce((n, item) => n + item.rows.length, 0) <= SHORT_QUOTE_ROWS,
  });
  if (one) return done({ ...one, ...whole });

  // Over pages at full size, its usual spacing first.
  const spacings = [false, true].map((tight) => ({ scale: 1, tight }));
  for (const spacing of spacings) {
    const setting = { ...spacing, carry: "closing", split: null } as const;
    if (wellFilled(await pages(setting))) return done(setting);
  }
  for (const spacing of spacings) {
    for (const { key } of items.filter((item) => itemSplitAt(item) !== null)) {
      const setting = { ...spacing, carry: "closing", split: key } as const;
      const laid = await pages(setting);
      const breaks = pageOf(laid, itemTag(key));
      const rest = pageOf(laid, itemTag(key, true));
      if (wellFilled(laid) && breaks >= 0 && rest === breaks + 1) return done(setting);
    }
  }
  for (const spacing of spacings) {
    const setting = { ...spacing, ...whole };
    if (!overflows(await pages(setting))) return done(setting);
  }
  return done({ scale: 1, tight: false, carry: "closing", split: null, loose: true });
};
