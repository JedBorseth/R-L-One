import {
  type InnerSleeveGeometry,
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
   * The sleeve flat, cut to the outer's blank length and cross scores part for part, so the
   * two always line up. Null when the outer has no scores to cut it to.
   */
  readonly sleeve: InnerSleeveGeometry | null;
  readonly board: JobSheetBoard | null;
  /** The steps that make the sleeve, before it goes to the laminator. */
  readonly operations: ReadonlyArray<JobSheetOperation>;
}

/** The job's inner sleeve, or null when the spec has none. */
export const laminatedInner = (sheet: JobSheet): LaminatedInner | null =>
  sheet.innerSleeve
    ? {
        sleeve: innerSleeveOf(sheet),
        board: sheet.innerSleeve.board,
        operations: sheet.operations.filter((op) => op.piece === "inner"),
      }
    : null;

/** The steps that make the outer (all of them, when the job has no sleeve). */
export const outerOperations = (sheet: JobSheet): ReadonlyArray<JobSheetOperation> =>
  sheet.operations.filter((op) => op.piece !== "inner");
