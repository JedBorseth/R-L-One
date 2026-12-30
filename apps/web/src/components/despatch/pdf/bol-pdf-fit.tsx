import type { CompanySettings, DespatchDetail, DraftDespatch } from "@rl-one/domain";
import { type Fit, fitOnePage, shrinkFloor, wellFilled } from "@/components/pdf/kit/fit";
import { type PageLayout, renderPdf } from "@/components/pdf/kit/layout";
import { px } from "@/components/pdf/kit/theme";
import { BOL_FULL_SIZE, BolPdf, type BolSetting } from "./bol-pdf";
import { DraftBolPdf } from "./draft-bol-pdf";

/**
 * How each BOL and draft BOL is set on its pages.
 *
 * A BOL is a customer document (components/pdf/kit/fit.ts): one page at full size when it fits;
 * else with its gaps closed up; else closed up and shrunk, but never so far that its 9pt body
 * text prints under 6.5pt. A short BOL (`SHORT_BOL_LINES` lines or fewer) is always one page,
 * shrunk further if it must be. One that still runs over prints at full size over as many pages
 * as it takes: the table's headings at the top of each, no line parted between pages, the last
 * lines going over with the total and the signatures, and "BOL 30002 · Page 2 of 3" at the foot.
 *
 * A draft BOL is shop-floor paperwork: always one page, closed up and shrunk as far as it takes.
 */

/** The smallest a BOL is shrunk to stay on one page: its 12px (9pt) body text at 6.5pt. */
export const MIN_BOL_SCALE = shrinkFloor(px(12));
/** A BOL of this many lines or fewer is always one page. */
export const SHORT_BOL_LINES = 10;
/** How many of the last lines go over with the total and the signatures, most first. */
const KEEPS = [3, 2, 1];
/** The smallest a draft is shrunk to stay on its one page. */
export const MIN_DRAFT_SCALE = 0.3;

/** A BOL set, with what fitting found. */
export interface BolFit extends BolSetting {
  /** How full each page is, 0 to 1. */
  readonly fills: ReadonlyArray<number>;
}

const fills = (pages: ReadonlyArray<PageLayout>) =>
  pages.map((p) => Math.round(p.fill * 100) / 100);

/** How `despatch` prints: see the top of this file. */
export const fitBol = async (
  despatch: DespatchDetail,
  company: CompanySettings | null,
): Promise<BolFit> => {
  const render = async (setting: BolSetting) =>
    (
      await renderPdf((onLayout) => (
        <BolPdf bols={[{ despatch, setting }]} company={company} onLayout={onLayout} />
      ))
    ).pages;
  const one = await fitOnePage((fit) => render({ ...BOL_FULL_SIZE, ...fit }), {
    floor: MIN_BOL_SCALE,
    short: despatch.lines.length <= SHORT_BOL_LINES,
  });
  if (one) {
    const setting = { ...BOL_FULL_SIZE, ...one };
    return { ...setting, fills: fills(await render(setting)) };
  }
  // Over pages at full size, keeping as many lines with the total as leave every page well
  // filled; when none does, the one whose emptiest page (but the last) is fullest.
  const tries: Array<BolFit> = [];
  for (const keep of KEEPS) {
    const setting: BolSetting = { ...BOL_FULL_SIZE, paged: true, keep };
    const pages = await render(setting);
    const tried = { ...setting, fills: fills(pages) };
    if (wellFilled(pages)) return tried;
    tries.push(tried);
  }
  const emptiest = (f: BolFit) => Math.min(...f.fills.slice(0, -1));
  return tries.reduce((best, f) => (emptiest(f) > emptiest(best) ? f : best));
};

/** The settings of each BOL, in order, for `BolPdf`'s `bols`. */
export const fitBols = async (
  despatches: ReadonlyArray<DespatchDetail>,
  company: CompanySettings | null,
) => {
  const out: Array<{ despatch: DespatchDetail; setting: BolSetting; fit: BolFit }> = [];
  // One at a time: each fit renders several times, and renders share react-pdf's font cache.
  for (const despatch of despatches) {
    const fit = await fitBol(despatch, company);
    const { fills: _, ...setting } = fit;
    out.push({ despatch, setting, fit });
  }
  return out;
};

/** How a draft BOL fits its one page; at `MIN_DRAFT_SCALE` when even that runs over. */
export const fitDraftBol = async (draft: DraftDespatch): Promise<Fit> => {
  const render = async (fit: Fit) =>
    (await renderPdf((onLayout) => <DraftBolPdf draft={draft} fit={fit} onLayout={onLayout} />))
      .pages;
  const fit = await fitOnePage(render, { floor: MIN_DRAFT_SCALE, short: false });
  return fit ?? { scale: MIN_DRAFT_SCALE, tight: true };
};
