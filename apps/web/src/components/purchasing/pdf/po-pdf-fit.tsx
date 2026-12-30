import { fitOnePage, shrinkFloor, wellFilled } from "@/components/pdf/kit/fit";
import { type PageLayout, renderPdf } from "@/components/pdf/kit/layout";
import { linesToPrint } from "@/components/purchasing/po-wording";
import { ONE_PAGE, PO_BASE, type PoSetting, PurchaseOrderPdf } from "./po-pdf";
import type { PoPdfInput } from "./po-pdf-data";

/**
 * How each purchase order is set, by the page rule for supplier and customer documents
 * (components/pdf/kit/fit.ts). An order prints on one page whenever it can stay readable: at
 * full size when it fits; else with its gaps closed up; else closed up and shrunk just enough,
 * but never so far that its 9 pt body text prints under 6.5 pt. A short order (`SHORT_PO_LINES`
 * lines or fewer) always stays on one page. One that still runs over prints at full size over
 * as many pages as it takes, every page well filled, the table's headings on each:
 *
 * 1. the last few lines go over with the totals, notes and closing line, so those never stand
 *    alone; as many as leave every page well filled, three if that works;
 * 2. else, when the notes make that block taller than a page, it may break anywhere (`loose`):
 *    better parted than cut off.
 *
 * A long board order goes over pages like any other, where its HTML print squeezed it onto one
 * (docs/departures.md, "A long board order prints over several pages").
 */

/** The smallest an order is shrunk to stay on one page: its 9 pt body text at 6.5 pt. */
export const MIN_SCALE = shrinkFloor(PO_BASE);

/** An order with this many lines or fewer always prints on one page. */
export const SHORT_PO_LINES = 10;

/** How many of the last lines go over with the totals, in the order they are tried. */
const CARRIES = [3, 4, 5, 6, 2, 1];

/** An order set, with what fitting found. */
export interface PoFit extends PoSetting {
  /** How full each page is, 0 to 1. */
  readonly fills: ReadonlyArray<number>;
  /** Renders it took to find. */
  readonly tries: number;
}

/** How `input` prints: see the top of this file. */
export const fitPurchaseOrder = async (input: PoPdfInput): Promise<PoFit> => {
  let tries = 0;
  const seen = new Map<string, ReadonlyArray<PageLayout>>();
  const render = async (setting: PoSetting) => {
    const key = JSON.stringify(setting);
    const known = seen.get(key);
    if (known) return known;
    tries += 1;
    const { pages } = await renderPdf((onLayout) => (
      <PurchaseOrderPdf title="" orders={[{ input, setting }]} onLayout={onLayout} />
    ));
    seen.set(key, pages);
    return pages;
  };
  const done = (setting: PoSetting, pages: ReadonlyArray<PageLayout>): PoFit => ({
    ...setting,
    fills: pages.map((p) => Math.round(p.fill * 100) / 100),
    tries,
  });

  const lines = linesToPrint(input.order).length;
  const one = await fitOnePage((fit) => render({ ...ONE_PAGE, ...fit }), {
    floor: MIN_SCALE,
    short: lines <= SHORT_PO_LINES,
  });
  if (one) {
    const setting = { ...ONE_PAGE, ...one };
    return done(setting, await render(setting));
  }

  // Full size over several pages.
  const paged = (carry: number, loose = false): PoSetting => ({
    scale: 1,
    tight: false,
    paged: true,
    carry,
    loose,
  });
  // An order with no lines left (all cancelled) has only its closing to carry.
  const carries = lines === 0 ? [0] : CARRIES.filter((c) => c <= lines);
  let fallback: { setting: PoSetting; pages: ReadonlyArray<PageLayout> } | null = null;
  for (const carry of carries) {
    const setting = paged(carry);
    const pages = await render(setting);
    if (pages.some((p) => p.overflow)) continue;
    if (wellFilled(pages)) return done(setting, pages);
    fallback ??= { setting, pages };
  }
  if (fallback) return done(fallback.setting, fallback.pages);
  // The closing block is taller than a page however it is set: let it break.
  const setting = paged(Math.min(3, lines), true);
  return done(setting, await render(setting));
};

/** The settings of each order, in order, for `PurchaseOrderPdf`'s `orders`. */
export const fitPurchaseOrders = async (
  inputs: ReadonlyArray<PoPdfInput>,
): Promise<
  ReadonlyArray<{ readonly input: PoPdfInput; readonly setting: PoSetting; readonly fit: PoFit }>
> => {
  const out = [];
  // One at a time: each fit renders several times, and renders share react-pdf's font cache.
  for (const input of inputs) {
    const fit = await fitPurchaseOrder(input);
    const { fills: _, tries: __, ...setting } = fit;
    out.push({ input, setting, fit });
  }
  return out;
};
