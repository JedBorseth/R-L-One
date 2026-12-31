import { blanksOnSheet } from "./BoardDecision.ts";
import { partitionsOnSheet } from "./PartitionSheets.ts";
import { type JobBoardLayout, withOverage } from "./Production.ts";

/** A sheet's size, sixteenths: across the deckle and down the chop. Null when not known. */
export interface SheetSize16ths {
  readonly width16ths: number | null;
  readonly length16ths: number | null;
}

/**
 * Why a board's number out or % used is not given:
 * - `sheet_unknown`, `blank_unknown`: a size is missing, so nothing can be worked out;
 * - `does_not_fit`: the blank does not fit the sheet;
 * - `item_differs`: the job counts more out of its own sheet than its blank's size gives
 *   (`fits`: a nested die, or a wrong size on the item), so its number comes without a % used.
 */
export type BoardUseProblem = "sheet_unknown" | "blank_unknown" | "does_not_fit" | "item_differs";

/** What a job gets out of one sheet of a board. */
export interface BoardUse {
  /** Blanks out of one sheet; null when not known or the blank does not fit. */
  readonly up: number | null;
  /** % of the sheet those blanks use; null when not known. */
  readonly usedPct: number | null;
  /** Sheets of this board the whole job needs, with no overage; null when not known. */
  readonly needed: number | null;
  /** Blanks the sizes alone give, 0 when none fits; null when a size is not known. */
  readonly fits: number | null;
  readonly problem: BoardUseProblem | null;
}

/**
 * What a job gets out of one sheet of a board it can be issued: how many out, the % of the sheet
 * used and the sheets the job needs of it. Laid out with `blanksOnSheet`, as Board decisions
 * does.
 *
 * On the job's own sheet (`own`, or any board of exactly that size) the number out is the one
 * the job's sheets are counted at, and the sheets needed are the job's (`boardRequiredQty`): the
 * item may cut fewer out than would fit. On another sheet both come from the layout. The sheets
 * needed of another sheet are not given when the job also needs sheets that are not cut from its
 * main blank (a second component, an inner sleeve), which this blank says nothing about.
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
 * Sheets of a board for each sheet the job counts, overage included: 0.5 for a board with twice
 * as many out. 1 when the sheets needed of it are not known.
 */
const sheetsPerJobSheet = (use: BoardUse | null, boardRequiredQty: number, pct: number) =>
  use === null || use.needed === null || boardRequiredQty <= 0
    ? 1
    : withOverage(use.needed, pct) / withOverage(boardRequiredQty, pct);

/** Sheets of a board that stand for `jobSheets` of the sheets the job counts, rounded up. */
export const sheetsOfBoard = (
  jobSheets: number,
  use: BoardUse | null,
  boardRequiredQty: number,
  pct: number,
): number => Math.ceil(jobSheets * sheetsPerJobSheet(use, boardRequiredQty, pct) - 1e-6);

/** The sheets the job counts that `sheets` of a board stand for (not rounded). */
export const jobSheetsOf = (
  sheets: number,
  use: BoardUse | null,
  boardRequiredQty: number,
  pct: number,
): number => sheets / sheetsPerJobSheet(use, boardRequiredQty, pct);
