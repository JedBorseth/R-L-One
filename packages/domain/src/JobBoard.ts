import * as Schema from "effect/Schema";
import { IsoDate } from "./Common.ts";

/**
 * Where a job's board is, from its POs, goods in and issues:
 * - `not_needed`: its spec names no board, it is a kit job made from its components, or it came
 *   over from OrderlineBOX;
 * - `issued`: board has gone to the job;
 * - `received`: board is in and held for the job, none issued yet;
 * - `ordered` / `late`: on a PO not yet in, due on or after / before today;
 * - `from_stock`: cut from a stock sheet (its item's, or one a board decision chose), none issued
 *   yet;
 * - `to_order`: none ordered, held or issued.
 */
export const JobBoardState = Schema.Literals([
  "not_needed",
  "to_order",
  "from_stock",
  "ordered",
  "late",
  "received",
  "issued",
]);
export type JobBoardState = typeof JobBoardState.Type;

/**
 * The board a job runs on and where it is (OrderlineBOX PCKe026, PCKe012, PCKt037). The outer board
 * only; a laminated box's inner sleeve is on the job sheet. It reserves nothing: stock sheets stay
 * free stock until they are issued. But free sheets show against one job at a time, in the order
 * the jobs were given them, so two jobs never both count the same ones as in stock.
 */
export class JobBoard extends Schema.Class<JobBoard>("JobBoard")({
  state: JobBoardState,
  /** `mill`: a grade bought for the job. */
  source: Schema.Literals(["stock", "mill"]),
  /** "ECT 32"; empty when the material names none. */
  grade: Schema.String,
  fluteCode: Schema.NullOr(Schema.String),
  /** Of a stock sheet. */
  partNo: Schema.NullOr(Schema.String),
  /** Of the earliest open board PO, else the spec's board supplier. */
  supplierCode: Schema.NullOr(Schema.String),
  supplierName: Schema.NullOr(Schema.String),
  /** Due first, for the job or its order line. */
  poNo: Schema.NullOr(Schema.Int),
  /** Of the board still on order. */
  dueOn: Schema.NullOr(IsoDate),
  /** When the last of it is due: the job has all its board only then. */
  lastDueOn: Schema.optionalKey(Schema.NullOr(IsoDate)),
  /**
   * As bought, held and issued: quantity x pieces per box / (number up x press sheets on an order
   * sheet), rounded up, no overs, plus the second component's sheets.
   */
  sheetsRequired: Schema.Int,
  /** `sheetsRequired` with the overage stock board is issued with. */
  sheetsToIssue: Schema.optionalKey(Schema.Int),
  /**
   * The order sheet, or the stock sheet; the machine may run a smaller press sheet cut from it.
   * Null when not known.
   */
  sheetWidth16ths: Schema.NullOr(Schema.Int),
  sheetLength16ths: Schema.NullOr(Schema.Int),
  onOrderQty: Schema.Number,
  /** Sheets on pallets held for the job. */
  heldQty: Schema.Number,
  /** Net of returns. */
  issuedQty: Schema.Number,
  /**
   * Of the stock board part, held for no job and left once the jobs promised it earlier have
   * theirs; 0 for a mill board.
   */
  stockQty: Schema.Number,
  /** Free stock promised to those earlier jobs. */
  promisedQty: Schema.Number,
  /**
   * Of the pallets held for the job, else, for a stock sheet, of the part's free pallets, most
   * sheets first.
   */
  locations: Schema.Array(Schema.String),
  /**
   * Issued, held for the job, or free stock left for it (`stockQty`). False is OrderlineBOX's
   * "board short" (red cross). True when none is needed.
   */
  inStock: Schema.Boolean,
}) {}

/**
 * For what is left to run on a job's first step: its share of the sheets Issue board issues, or of
 * those issued when that is more. Null when the board's sheets aren't known.
 */
export const sheetsToBring = (step: {
  readonly board: Pick<JobBoard, "sheetsRequired" | "sheetsToIssue" | "issuedQty"> | null;
  readonly plannedQty: number;
  readonly remainingQty: number;
}): number | null => {
  const { board, plannedQty, remainingQty } = step;
  if (board === null || board.sheetsRequired <= 0) return null;
  const all = Math.max(board.sheetsToIssue ?? board.sheetsRequired, Math.ceil(board.issuedQty));
  return plannedQty > 0 ? Math.ceil((all * Math.min(remainingQty, plannedQty)) / plannedQty) : all;
};
