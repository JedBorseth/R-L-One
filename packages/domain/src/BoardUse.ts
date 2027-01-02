import { blanksOnSheet } from "./BoardDecision.ts";
import { partitionsOnSheet } from "./PartitionSheets.ts";
import { type JobBoardLayout, withOverage } from "./Production.ts";

/** Across the deckle and down the chop. Null when not known. */
export interface SheetSize16ths {
  readonly width16ths: number | null;
  readonly length16ths: number | null;
}

/**
 * `sheet_unknown`, `blank_unknown`: a size is missing. `item_differs`: the job counts more out of
 * its own sheet than its blank's size gives (`fits`: a nested die, or a wrong size on the item), so
 * its number comes without a % used.
 */
export type BoardUseProblem = "sheet_unknown" | "blank_unknown" | "does_not_fit" | "item_differs";

export interface BoardUse {
  /** Blanks out of one sheet; null when not known or the blank does not fit. */
  readonly up: number | null;
  /** Of the sheet, by those blanks. */
  readonly usedPct: number | null;
  /** Sheets for the whole job, with no overage. */
  readonly needed: number | null;
  /** Blanks the sizes alone give, 0 when none fits. */
  readonly fits: number | null;
  readonly problem: BoardUseProblem | null;
}

/**
 * On the job's own sheet (`own`, or any board of exactly that size) the number out is the one the
 * job's sheets are counted at, and the sheets needed are the job's: the item may cut fewer out than
 * would fit. On another sheet both come from the layout (`blanksOnSheet`), and the sheets needed
 * are not given when the job also needs sheets not cut from its main blank (a second component, an
 * inner sleeve).
 */
export const boardUse = (
  layout: JobBoardLayout,
  boardRequiredQty: number,
  sheet: SheetSize16ths,
  own: boolean,
): BoardUse => {
  const onJobSheet =
    own ||
    (layout.sheetWidth16ths !== null &&
      layout.sheetLength16ths !== null &&
      sheet.width16ths === layout.sheetWidth16ths &&
      sheet.length16ths === layout.sheetLength16ths);
  const counted = onJobSheet ? layout.numberUp : null;
  const needed = onJobSheet ? boardRequiredQty : null;
  if (!sheet.width16ths || !sheet.length16ths) {
    return { up: counted, usedPct: null, needed, fits: null, problem: "sheet_unknown" };
  }
  if (!layout.blankWidth16ths || !layout.blankLength16ths) {
    return { up: counted, usedPct: null, needed, fits: null, problem: "blank_unknown" };
  }
  const fit =
    partitionsOnSheet(layout.partition, sheet.width16ths / 16, sheet.length16ths / 16) ??
    blanksOnSheet(
      layout.blankWidth16ths,
      layout.blankLength16ths,
      sheet.width16ths,
      sheet.length16ths,
      layout.rotate,
    );
  const fits = fit.up;
  if (counted !== null) {
    return counted > fits
      ? { up: counted, usedPct: null, needed, fits, problem: "item_differs" }
      : { up: counted, usedPct: (fit.usedPct * counted) / fits, needed, fits, problem: null };
  }
  if (fits <= 0) return { up: null, usedPct: null, needed, fits, problem: "does_not_fit" };
  return {
    up: fit.up,
    usedPct: fit.usedPct,
    needed:
      needed ??
      (layout.otherSheets > 0 ? null : Math.max(1, Math.ceil(layout.blanks / fit.up - 1e-9))),
    fits,
    problem: null,
  };
};

/**
 * Overage included: 0.5 for a board with twice as many out. 1 when the sheets needed of it are not
 * known.
 */
const sheetsPerJobSheet = (use: BoardUse | null, boardRequiredQty: number, pct: number) =>
  use === null || use.needed === null || boardRequiredQty <= 0
    ? 1
    : withOverage(use.needed, pct) / withOverage(boardRequiredQty, pct);

/** Rounded up. */
export const sheetsOfBoard = (
  jobSheets: number,
  use: BoardUse | null,
  boardRequiredQty: number,
  pct: number,
): number => Math.ceil(jobSheets * sheetsPerJobSheet(use, boardRequiredQty, pct) - 1e-6);

/** Not rounded. */
export const jobSheetsOf = (
  sheets: number,
  use: BoardUse | null,
  boardRequiredQty: number,
  pct: number,
): number => sheets / sheetsPerJobSheet(use, boardRequiredQty, pct);
