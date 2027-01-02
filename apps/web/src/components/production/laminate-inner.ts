import {
  type InnerSleeveGeometry,
  innerSleeveHasOwnSize,
  innerSleeveOf,
  type JobSheet,
  type JobSheetBoard,
  type JobSheetOperation,
} from "@rl-one/domain";

/** A laminated box's inner sleeve, glued to the back of the outer's body and folded with it. */
export interface LaminatedInner {
  /**
   * Its own size when the item gives it one, else cut to the outer's cross scores, so the two
   * always line up. Null when there is neither.
   */
  readonly sleeve: InnerSleeveGeometry | null;
  readonly ownSize: boolean;
  /** Sleeves glued in one box: 2 when it is joined from two sheets. */
  readonly piecesPerBox: number;
  readonly board: JobSheetBoard | null;
  /** The steps that make the sleeve, before it goes to the laminator. */
  readonly operations: ReadonlyArray<JobSheetOperation>;
}

const innerSizeOf = (sheet: JobSheet) => ({
  ...sheet,
  innerBlankWidth16ths: sheet.innerSleeve?.blankWidth16ths ?? 0,
  innerBlankLength16ths: sheet.innerSleeve?.blankLength16ths ?? 0,
  innerCrossScores16ths: sheet.innerSleeve?.crossScores16ths ?? [],
});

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

export const outerOperations = (sheet: JobSheet): ReadonlyArray<JobSheetOperation> =>
  sheet.operations.filter((op) => op.piece !== "inner");
