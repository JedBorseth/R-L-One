import { type JobSheet, JobSheetOperation } from "@rl-one/domain";

/**
 * The inner piece of a laminated box: a sleeve, scored in the same places as the outer box's
 * panels so the laminated blank still folds as a box, glued to the back of the outer's body
 * (between its mill scores). Its board is custom ordered or cut from stock sheets.
 */
export interface InnerSleeve {
  /** Inside size of the sleeve folded up, sixteenths. */
  readonly length16ths: number;
  readonly width16ths: number;
  /** The sleeve's height: the outer's depth. */
  readonly depth16ths: number;
  /** Flat sleeve: height × length, sixteenths. */
  readonly blankWidth16ths: number;
  readonly blankLength16ths: number;
  /** Glue tab, then the four panels (W, L, W, L), as on the outer. */
  readonly crossScores16ths: ReadonlyArray<number>;
  readonly glueFlap16ths: number;
  readonly board: InnerBoard;
  /** The steps that make the sleeve, before it goes to the laminator. */
  readonly operations: ReadonlyArray<JobSheetOperation>;
}

export interface InnerBoard {
  /** `stock`: cut from a stocked sheet; `mill`: sheets ordered for the job. */
  readonly source: "stock" | "mill";
  readonly grade: string;
  readonly fluteCode: string | null;
  readonly partNo: string | null;
  readonly supplierCode: string | null;
  readonly supplierName: string | null;
  readonly sheetDeckle16ths: number;
  readonly sheetChop16ths: number;
  readonly numberUp: number;
  readonly sheetsRequired: number;
}

/**
 * STAND-IN until the spec keeps the inner piece: a sleeve worked out from the outer box so
 * the two-page laminated docket can be reviewed. Each panel is 1/8" smaller than the outer's
 * so it folds inside it, the glue tab matches, and the height is the outer's depth. Null
 * when the outer is not a slotted blank with a glue tab and four panels.
 */
export const standInSleeve = (sheet: JobSheet): InnerSleeve | null => {
  const cross = sheet.crossScores16ths;
  const mill = sheet.millScores16ths;
  if (cross.length !== 5 || mill.length !== 3) return null;
  const [tab = 0, ...panels] = cross;
  const inner = panels.map((p) => p - 2);
  const height = mill[1] ?? 0;
  const length = tab + inner.reduce((a, b) => a + b, 0);
  return {
    length16ths: Math.max(0, sheet.length16ths - 2),
    width16ths: Math.max(0, sheet.width16ths - 2),
    depth16ths: sheet.depth16ths,
    blankWidth16ths: height,
    blankLength16ths: length,
    crossScores16ths: [tab, ...inner],
    glueFlap16ths: tab,
    board: {
      source: "mill",
      grade: "ECT 32 B",
      fluteCode: "B",
      partNo: null,
      supplierCode: sheet.board?.supplierCode ?? null,
      supplierName: sheet.board?.supplierName ?? null,
      sheetDeckle16ths: height,
      sheetChop16ths: length,
      numberUp: 1,
      sheetsRequired: sheet.quantity,
    },
    operations: [
      new JobSheetOperation({
        seq: 5,
        machineCode: "—",
        machineDescription: "",
        operationCode: null,
        operationDescription: "Score and cut the sleeve",
        plannedOn: null,
        plannedQty: sheet.quantity,
        bookedQty: 0,
        setupMinutes: 0,
        runSpeed: 0,
        operators: 0,
        estimatedHours: 0,
        completedAt: null,
      }),
    ],
  };
};
