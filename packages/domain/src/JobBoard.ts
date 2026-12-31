import * as Schema from "effect/Schema";
import { IsoDate } from "./Common.ts";

/**
 * Where a job's board is, from its POs, goods in and issues:
 *
 * - `not_needed`: its spec names no board (bought in, labour only), it is a kit job made from
 *   its components, or it came over from OrderlineBOX;
 * - `issued`: board has gone to the job;
 * - `received`: board is in and held for the job, none issued yet;
 * - `ordered` / `late`: on a PO not yet in, due on or after / before today;
 * - `from_stock`: cut from a stock sheet (its item's, or one a board decision chose), none
 *   issued yet;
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
 * The board a job runs on and where it is, for the planning rows, the Production Plan and the
 * machines' work-to lists (OrderlineBOX PCKe026, PCKe012, PCKt037). The outer board only; a
 * laminated box's inner sleeve is on the job sheet.
 *
 * It says where the board is and reserves nothing: stock sheets stay free stock until they are
 * issued. But free sheets show against one job at a time, in the order the jobs were given them
 * (the board decision, or the job being raised for an item on a stock sheet), so two jobs never
 * both count the same ones as in stock.
 */
export class JobBoard extends Schema.Class<JobBoard>("JobBoard")({
  state: JobBoardState,
  /** `stock`: cut from a stocked board sheet; `mill`: a grade bought for the job. */
  source: Schema.Literals(["stock", "mill"]),
  /** The grade, e.g. "ECT 32"; empty when the material names none. */
  grade: Schema.String,
  fluteCode: Schema.NullOr(Schema.String),
  /** The stock board part, for a stock sheet (its item's, or a board decision's). */
  partNo: Schema.NullOr(Schema.String),
  /** The supplier of the earliest open board PO, else the spec's board supplier. */
  supplierCode: Schema.NullOr(Schema.String),
  supplierName: Schema.NullOr(Schema.String),
  /** The open board PO due first, for the job or its order line. */
  poNo: Schema.NullOr(Schema.Int),
  /** When the board still on order is due; null when none is on order. */
  dueOn: Schema.NullOr(IsoDate),
  /** When the last of it is due: the job has all its board only then. */
  lastDueOn: Schema.optionalKey(Schema.NullOr(IsoDate)),
  /**
   * Sheets the quantity needs, as they are bought, held and issued: quantity x pieces per box /
   * (number up x press sheets on an order sheet), rounded up, no overs, plus the second
   * component's sheets when the spec has one.
   */
  sheetsRequired: Schema.Int,
  /** The sheets to issue in all: `sheetsRequired` with the overage stock board is issued with. */
  sheetsToIssue: Schema.optionalKey(Schema.Int),
  /**
   * The sheet they are, sixteenths: the order sheet, or the stock sheet. The machine may run a
   * smaller press sheet cut from it. Null when not known.
   */
  sheetWidth16ths: Schema.NullOr(Schema.Int),
  sheetLength16ths: Schema.NullOr(Schema.Int),
  onOrderQty: Schema.Number,
  /** Sheets on pallets held for the job. */
  heldQty: Schema.Number,
  /** Sheets issued to the job, net of returns. */
  issuedQty: Schema.Number,
  /**
   * Free stock of the stock board part (held for no job) left for this job, once the jobs
   * promised it earlier have theirs; 0 for a mill board.
   */
  stockQty: Schema.Number,
  /** Free stock of it promised to those earlier jobs. */
  promisedQty: Schema.Number,
  /**
   * Where the board is: the locations of the pallets held for the job, else, for a stock
   * sheet, of the stock board part's free pallets, most sheets first.
   */
  locations: Schema.Array(Schema.String),
  /**
   * The board the job still needs is here: issued, held for it, or in the free stock of its
   * stock sheet left for it (`stockQty`). False is OrderlineBOX's "board short" (red cross). True when none is needed.
   */
  inStock: Schema.Boolean,
}) {}

/**
 * Sheets to bring for what is left to run on a job's first step: its share of the sheets Issue
 * board issues, or of those issued when that is more. Null when the board's sheets aren't known.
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
