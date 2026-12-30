import {
  type InnerSleeveGeometry,
  innerSleeveHasOwnSize,
  innerSleeveOf,
  type JobSheet,
  type JobSheetBoard,
  type JobSheetOperation,
} from "@rl-one/domain";

/**
 * The inner piece of a laminated box: a sleeve glued to the back of the outer's body
 * (between its mill scores) and folded with it. Its board is ordered for the job or cut
 * from stock sheets.
 */
export interface LaminatedInner {
  /**
   * The sleeve flat: its own size when the item gives it one, else cut to the outer's blank
   * length and cross scores part for part, so the two always line up. Null when it has no size
   * of its own and the outer has no scores to cut it to.
   */
  readonly sleeve: InnerSleeveGeometry | null;
  /** The sleeve has a size of its own, not the outer's. */
  readonly ownSize: boolean;
  /** Sleeves glued in one box: 2 when it is joined from two sheets. */
  readonly piecesPerBox: number;
  readonly board: JobSheetBoard | null;
  /** The steps that make the sleeve, before it goes to the laminator. */
  readonly operations: ReadonlyArray<JobSheetOperation>;
}

/** The job sheet's outer blank with the sleeve's own size, for `innerSleeveOf`. */
const innerSizeOf = (sheet: JobSheet) => ({
  ...sheet,
  innerBlankWidth16ths: sheet.innerSleeve?.blankWidth16ths ?? 0,
  innerBlankLength16ths: sheet.innerSleeve?.blankLength16ths ?? 0,
  innerCrossScores16ths: sheet.innerSleeve?.crossScores16ths ?? [],
});

/** The job's inner sleeve, or null when the spec has none. */
export const laminatedInner = (sheet: JobSheet): LaminatedInner | null =>
  sheet.innerSleeve
    ? {
        sleeve: innerSleeveOf(innerSizeOf(sheet)),
        ownSize: innerSleeveHasOwnSize(innerSizeOf(sheet)),
        piecesPerBox: sheet.innerSleeve.piecesPerBox,
        board: sheet.innerSleeve.board,
        operations: sheet.operations.filter((op) => op.piece === "inner"),
      }
    : null;

/** The steps that make the outer (all of them, when the job has no sleeve). */
export const outerOperations = (sheet: JobSheet): ReadonlyArray<JobSheetOperation> =>
  sheet.operations.filter((op) => op.piece !== "inner");
