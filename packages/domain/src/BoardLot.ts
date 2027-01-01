import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  atMost,
  InsufficientStock,
  InvalidState,
  NotFound,
  Positive,
  PositiveInt,
  RowId,
  Sixteenths,
  ValidationFailed,
} from "./Common.ts";
import { ItemNo } from "./ItemNumber.ts";
import { withoutItemCode } from "./PoItemCode.ts";

/**
 * Board by the sheet, traced by PO, and trim at $0 (docs/departures.md, "Board is tracked by
 * the sheet, by PO" and "Trim is reused at $0").
 *
 * Board is received, held and issued as sheets: one total per sheet size and grade, with the
 * sheets left per PO behind it (a **lot**: the PO number from the supplier's load tag). A lot
 * with no PO is "PO unknown" (`poRef` null). Nobody picks a pallet or a location for board.
 *
 * Trim is board cut down from leftovers, damaged sheets or stock board excess. Lots of at
 * least the cut-off (`TrimSettings.minSheets`, 50 to start) are moved into stock at $0 by size
 * and grade; smaller lots sit on the trim rack uncounted, and a job that uses rack trim says
 * so (`markRackTrim`) with the PO from the load tag.
 */

/**
 * A board PO reference as typed: trimmed, and "unknown" (any case) or empty means not known.
 * The item code a load tag carries after the PO number (`70158-Z1014A`, PoItemCode.ts) is cut
 * off: the lot is the PO's.
 */
export const normalisePoRef = (text: string | null | undefined): string | null => {
  const trimmed = withoutItemCode((text ?? "").trim().replace(/^PO\s*#?\s*/i, "")).trim();
  return trimmed === "" || trimmed.toLowerCase() === "unknown" ? null : trimmed;
};

/** "PO 70012", or "PO unknown". */
export const poRefText = (poRef: string | null) => (poRef === null ? "PO unknown" : `PO ${poRef}`);

/** The sheets of one board size left from one PO, free or held for one job. */
export class BoardLot extends Schema.Class<BoardLot>("BoardLot")({
  partId: RowId,
  partNo: Schema.String,
  /** Its board grade and sheet size, to name it by; null when its record does not say. */
  grade: Schema.NullOr(Schema.String),
  width16ths: Schema.NullOr(Schema.Int),
  length16ths: Schema.NullOr(Schema.Int),
  /** The board PO number on the load tag; null = PO unknown. */
  poRef: Schema.NullOr(Schema.String),
  /** The job the sheets are held for; null = free stock. */
  worksOrderNo: Schema.NullOr(Schema.Int),
  /** Its sheets; pounds for rolls. */
  sheets: Schema.Number,
  /** When the first of these sheets came in: lots are used oldest first. */
  receivedAt: Schema.Date,
  /** Cost a sheet (0 for trim); null without `costs.view`. */
  unitCost: Schema.NullOr(Schema.Number),
  isTrim: Schema.Boolean,
  /** Rolls (only when tracing a PO): `sheets` is then their weight in pounds. */
  isRoll: Schema.Boolean,
}) {}

/** The trim cut-off: what is big enough to track. */
export class TrimSettings extends Schema.Class<TrimSettings>("TrimSettings")({
  /** A lot is tracked from this many sheets of one size and grade. */
  minSheets: PositiveInt,
  /** The smallest sheet worth tracking, either way round; null = no minimum. */
  minWidth16ths: Schema.NullOr(PositiveInt),
  minLength16ths: Schema.NullOr(PositiveInt),
}) {}

/** Under the cut-off, or smaller than the minimum sheet: why a lot is not worth tracking. */
export const trimBelowCutOff = (
  settings: TrimSettings,
  lot: { readonly quantity: number; readonly width16ths: number; readonly length16ths: number },
): ReadonlyArray<string> => {
  const reasons: Array<string> = [];
  if (lot.quantity < settings.minSheets) {
    reasons.push(`${lot.quantity} sheets is under the trim cut-off of ${settings.minSheets}`);
  }
  const minW = settings.minWidth16ths ?? 0;
  const minL = settings.minLength16ths ?? 0;
  const fits = (w: number, l: number) => w >= minW && l >= minL;
  if (!fits(lot.width16ths, lot.length16ths) && !fits(lot.length16ths, lot.width16ths)) {
    reasons.push("the sheet is smaller than the minimum trim sheet");
  }
  return reasons;
};

/** Where moved trim came from: a job's leftover sheets, or stock board taken out, written off. */
export const TrimSource = Schema.Literals(["job", "stock"]);
export type TrimSource = typeof TrimSource.Type;

/** A move's source, or `added`: put in by hand (`addTrimLot`), from no job or stock board. */
export const TrimMoveSource = Schema.Literals(["job", "stock", "added"]);
export type TrimMoveSource = typeof TrimMoveSource.Type;

/** Sheets put into trim: one Move to trim, or a lot added by hand. */
export class TrimMove extends Schema.Class<TrimMove>("TrimMove")({
  id: RowId,
  source: TrimMoveSource,
  /** The job whose leftovers these were; it keeps the board's full cost. */
  fromWoNo: Schema.NullOr(Schema.Int),
  /**
   * The board they were cut from, and its sheets: the job's, or stock board taken out. Null and
   * 0 for a lot added by hand.
   */
  fromPartNo: Schema.NullOr(Schema.String),
  fromQuantity: Schema.Number,
  /** The trim part (size and grade) and the lot it went into. */
  partId: RowId,
  partNo: Schema.String,
  /** Its board grade and sheet size, to name it by; null when its record does not say. */
  grade: Schema.NullOr(Schema.String),
  width16ths: Schema.NullOr(Schema.Int),
  length16ths: Schema.NullOr(Schema.Int),
  palletId: RowId,
  quantity: Schema.Number,
  poRef: Schema.NullOr(Schema.String),
  /** Stock board's cost written off, else 0. Null without `costs.view`. */
  writeOffValue: Schema.NullOr(Schema.Number),
  reason: Schema.String,
  /** Moved though under the cut-off or the minimum sheet size, after the warning. */
  belowCutOff: Schema.Boolean,
  createdByName: Schema.NullOr(Schema.String),
  createdAt: Schema.Date,
}) {}

/** A job that used rack trim (uncounted), with the PO on the load tag. */
export class RackTrimUse extends Schema.Class<RackTrimUse>("RackTrimUse")({
  id: RowId,
  woNo: Schema.Int,
  /** null = unknown. */
  poRef: Schema.NullOr(Schema.String),
  note: Schema.String,
  createdByName: Schema.NullOr(Schema.String),
  createdAt: Schema.Date,
}) {}

/** A job's trim: rack trim it used and leftovers moved to trim from it. */
export class JobTrim extends Schema.Class<JobTrim>("JobTrim")({
  rackTrim: Schema.Array(RackTrimUse),
  movedToTrim: Schema.Array(TrimMove),
}) {}

/** How a board PO reached a job: as sheets, as rolls, as tracked trim, or as rack trim. */
export const TraceUse = Schema.Literals(["sheets", "rolls", "trim", "rack_trim"]);
export type TraceUse = typeof TraceUse.Type;

/** A job (and its customer order) that used board from a PO. */
export class BoardTraceJob extends Schema.Class<BoardTraceJob>("BoardTraceJob")({
  woNo: Schema.Int,
  use: TraceUse,
  /**
   * Board issued (net of returns), in pounds for rolls; null for rack trim, which is not counted.
   */
  sheets: Schema.NullOr(Schema.Number),
  partNo: Schema.NullOr(Schema.String),
  firstUsedAt: Schema.Date,
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  salesOrderNo: Schema.NullOr(Schema.Int),
  lineNo: Schema.NullOr(Schema.Int),
  customerPo: Schema.NullOr(Schema.String),
  specNo: Schema.NullOr(ItemNo),
  description: Schema.String,
}) {}

/** Everything that came of a board PO, for a recall. */
export class BoardTrace extends Schema.Class<BoardTrace>("BoardTrace")({
  poRef: Schema.String,
  /** The PO in RL One with that number, when there is one. */
  poNo: Schema.NullOr(PositiveInt),
  supplierCode: Schema.NullOr(Schema.String),
  supplierName: Schema.NullOr(Schema.String),
  jobs: Schema.Array(BoardTraceJob),
  /** Its sheets, rolls and trim still in stock. */
  inStock: Schema.Array(BoardLot),
  /** Sheets of it moved to trim, and trim added by hand with its number. */
  movedToTrim: Schema.Array(TrimMove),
}) {}

export const MoveToTrimInput = Schema.Struct({
  source: TrimSource,
  /** `job`: the job whose leftover sheets these are. */
  woNo: Schema.optionalKey(PositiveInt),
  /** `stock`: the stock board taken out to trim. */
  fromPartId: Schema.optionalKey(RowId),
  /**
   * `stock`: the PO lot to take it from (null = the PO unknown lot); omit to take free
   * sheets oldest PO first.
   */
  fromPoRef: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /**
   * Full sheets the trim was cut from, default `quantity`: taken out of stock for `stock`, and
   * for `job` no longer with the job, so reconciling it does not return them as well.
   */
  fromQuantity: Schema.optionalKey(Positive.check(atMost("quantity"))),
  /** The trimmed sheet's grade (board material) and size. */
  materialId: RowId,
  width16ths: Sixteenths.check(atMost("sixteenths")).pipe(Schema.check(Schema.isGreaterThan(0))),
  length16ths: Sixteenths.check(atMost("sixteenths")).pipe(Schema.check(Schema.isGreaterThan(0))),
  quantity: PositiveInt.check(atMost("quantity")),
  /**
   * The PO the sheets were first bought on, from the load tag; null or "unknown" = not known.
   * Omitted on stock board: the PO of the lot taken from (one PO only).
   */
  poRef: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** Why; required for stock board, which is written off. */
  reason: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
  /** Move a lot under the cut-off or smaller than the minimum sheet anyway. */
  acceptBelowCutOff: Schema.optionalKey(Schema.Boolean),
});
export type MoveToTrimInput = typeof MoveToTrimInput.Type;

export const AddTrimLotInput = Schema.Struct({
  /** The sheet's grade (board material) and size. */
  materialId: RowId,
  width16ths: Sixteenths.check(atMost("sixteenths")).pipe(Schema.check(Schema.isGreaterThan(0))),
  length16ths: Sixteenths.check(atMost("sixteenths")).pipe(Schema.check(Schema.isGreaterThan(0))),
  quantity: PositiveInt.check(atMost("quantity")),
  /** The PO on the load tag; null or "unknown" = not known. */
  poRef: Schema.NullOr(Schema.String.check(Schema.isMaxLength(40))),
  /** Where the sheets turned up: "Opening count", "Found on floor". */
  reason: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500)),
  /** Add a lot under the cut-off or smaller than the minimum sheet anyway. */
  acceptBelowCutOff: Schema.optionalKey(Schema.Boolean),
});
export type AddTrimLotInput = typeof AddTrimLotInput.Type;

export class BoardLotRpcs extends RpcGroup.make(
  /**
   * Board sheets per PO: each size's lots (free, and held per job), oldest first. With `woNo`,
   * only free lots and those held for that job: what can be issued to it.
   */
  Rpc.make("listBoardLots", {
    payload: {
      partId: Schema.optionalKey(RowId),
      woNo: Schema.optionalKey(PositiveInt),
      /** Only trim (sheets moved to trim, at $0). */
      trimOnly: Schema.optionalKey(Schema.Boolean),
    },
    success: Schema.Array(BoardLot),
  }),
  /**
   * Recall tracing: from a board PO number (as on the supplier's load tag) to every job and
   * customer order that used its sheets, as sheets, tracked trim or rack trim, and what of it
   * is still in stock.
   */
  Rpc.make("traceBoardPo", {
    payload: { poRef: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(40)) },
    success: BoardTrace,
  }),
  Rpc.make("getTrimSettings", { payload: {}, success: TrimSettings }),
  Rpc.make("setTrimSettings", {
    payload: {
      minSheets: PositiveInt.check(atMost("quantity")),
      minWidth16ths: Schema.NullOr(PositiveInt.check(atMost("sixteenths"))),
      minLength16ths: Schema.NullOr(PositiveInt.check(atMost("sixteenths"))),
    },
    success: TrimSettings,
  }),
  /**
   * Move to trim: sheets into trim stock at $0, by size and grade, with the PO they were first
   * bought on. A job's leftovers leave the job's cost as it is (not a return). Stock board is
   * taken out of its stock and its cost written off, with a reason. Under the cut-off or the
   * minimum sheet it is refused unless `acceptBelowCutOff`.
   */
  Rpc.make("moveToTrim", {
    payload: MoveToTrimInput,
    success: TrimMove,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed, InsufficientStock]),
  }),
  /**
   * Add trim that was never on a job or in stock in RL One (an opening count, sheets found on
   * the floor): into trim stock at $0, on the same trim part `moveToTrim` uses for the grade and
   * size. Nothing is taken from a job or stock board, and nothing is written off. The cut-off is
   * `moveToTrim`'s.
   */
  Rpc.make("addTrimLot", {
    payload: AddTrimLotInput,
    success: TrimMove,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
  /**
   * A tracked trim lot run down to a few sheets: move what is left to the trim rack and clear
   * the count (a `trim` movement; trim is at $0, so nothing is written off). Free sheets only.
   */
  Rpc.make("moveTrimToRack", {
    payload: { partId: RowId, poRef: Schema.NullOr(Schema.String) },
    success: Schema.Struct({ sheets: Schema.Number }),
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** Moves to trim and lots added by hand, newest first: all, or from one job. */
  Rpc.make("listTrimMoves", {
    payload: { woNo: Schema.optionalKey(PositiveInt) },
    success: Schema.Array(TrimMove),
  }),
  /** A job's rack trim and the leftovers moved to trim from it. */
  Rpc.make("getJobTrim", {
    payload: { woNo: PositiveInt },
    success: JobTrim,
    error: NotFound,
  }),
  /**
   * Used rack trim: the job ran (all or partly) on uncounted rack trim, from this PO (null or
   * "unknown" = not known). No stock moves and no cost; the job no longer shows as waiting for
   * board. Marking the same PO twice keeps one.
   */
  Rpc.make("markRackTrim", {
    payload: {
      woNo: PositiveInt,
      poRef: Schema.NullOr(Schema.String.check(Schema.isMaxLength(40))),
      note: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
    },
    success: JobTrim,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("unmarkRackTrim", {
    payload: { id: RowId },
    success: JobTrim,
    error: NotFound,
  }),
).middleware(Authentication) {}
