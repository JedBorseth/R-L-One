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
 * Board by the sheet, traced by PO, and trim at $0 (docs/departures.md, "Board is tracked by the
 * sheet, by PO" and "Trim is reused at $0"). A **lot** is the sheets of a size and grade left from
 * one PO, by the number on the supplier's load tag (`poRef` null = "PO unknown"). Nobody picks a
 * pallet or a location for board. Trim is board cut down from leftovers, damaged sheets or stock
 * board excess. Lots of at least the cut-off (`TrimSettings.minSheets`, 50 to start) go into stock
 * at $0; smaller lots sit on the trim rack uncounted, and a job that uses rack trim says so
 * (`markRackTrim`).
 */

/**
 * "unknown" (any case) or empty means not known. The item code a load tag carries after the PO
 * number (`70158-Z1014A`, PoItemCode.ts) is cut off: the lot is the PO's.
 */
export const normalisePoRef = (text: string | null | undefined): string | null => {
  const trimmed = withoutItemCode((text ?? "").trim().replace(/^PO\s*#?\s*/i, "")).trim();
  return trimmed === "" || trimmed.toLowerCase() === "unknown" ? null : trimmed;
};

export const poRefText = (poRef: string | null) => (poRef === null ? "PO unknown" : `PO ${poRef}`);

/** Free, or held for one job. */
export class BoardLot extends Schema.Class<BoardLot>("BoardLot")({
  partId: RowId,
  partNo: Schema.String,
  /** To name it by; null when its record does not say. */
  grade: Schema.NullOr(Schema.String),
  width16ths: Schema.NullOr(Schema.Int),
  length16ths: Schema.NullOr(Schema.Int),
  poRef: Schema.NullOr(Schema.String),
  /** The job they are held for; null = free stock. */
  worksOrderNo: Schema.NullOr(Schema.Int),
  /** Pounds for rolls. */
  sheets: Schema.Number,
  /** The first of them: lots are used oldest first. */
  receivedAt: Schema.Date,
  /** A sheet (0 for trim); null without `costs.view`. */
  unitCost: Schema.NullOr(Schema.Number),
  isTrim: Schema.Boolean,
  /** Only when tracing a PO. */
  isRoll: Schema.Boolean,
}) {}

export class TrimSettings extends Schema.Class<TrimSettings>("TrimSettings")({
  /** A lot is tracked from this many sheets of one size and grade. */
  minSheets: PositiveInt,
  /** The smallest sheet worth tracking, either way round; null = no minimum. */
  minWidth16ths: Schema.NullOr(PositiveInt),
  minLength16ths: Schema.NullOr(PositiveInt),
}) {}

/** Empty when the lot is worth tracking. */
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

/** A job's leftover sheets, or stock board taken out, written off. */
export const TrimSource = Schema.Literals(["job", "stock"]);

/** `added`: put in by hand (`addTrimLot`), from no job or stock board. */
export const TrimMoveSource = Schema.Literals(["job", "stock", "added"]);
export type TrimMoveSource = typeof TrimMoveSource.Type;

/** One Move to trim, or a lot added by hand. */
export class TrimMove extends Schema.Class<TrimMove>("TrimMove")({
  id: RowId,
  source: TrimMoveSource,
  /** Whose leftovers these were; it keeps the board's full cost. */
  fromWoNo: Schema.NullOr(Schema.Int),
  /**
   * What they were cut from: the job's board, or stock board taken out. Null and 0 for a lot added
   * by hand.
   */
  fromPartNo: Schema.NullOr(Schema.String),
  fromQuantity: Schema.Number,
  /** The trim part and the lot it went into. */
  partId: RowId,
  partNo: Schema.String,
  /** To name it by; null when its record does not say. */
  grade: Schema.NullOr(Schema.String),
  width16ths: Schema.NullOr(Schema.Int),
  length16ths: Schema.NullOr(Schema.Int),
  palletId: RowId,
  quantity: Schema.Number,
  poRef: Schema.NullOr(Schema.String),
  /** Of stock board, else 0. Null without `costs.view`. */
  writeOffValue: Schema.NullOr(Schema.Number),
  reason: Schema.String,
  /** Moved all the same, after the warning. */
  belowCutOff: Schema.Boolean,
  createdByName: Schema.NullOr(Schema.String),
  createdAt: Schema.Date,
}) {}

/** Uncounted, with the PO on the load tag. */
export class RackTrimUse extends Schema.Class<RackTrimUse>("RackTrimUse")({
  id: RowId,
  woNo: Schema.Int,
  /** null = unknown. */
  poRef: Schema.NullOr(Schema.String),
  note: Schema.String,
  createdByName: Schema.NullOr(Schema.String),
  createdAt: Schema.Date,
}) {}

export class JobTrim extends Schema.Class<JobTrim>("JobTrim")({
  rackTrim: Schema.Array(RackTrimUse),
  movedToTrim: Schema.Array(TrimMove),
}) {}

export const TraceUse = Schema.Literals(["sheets", "rolls", "trim", "rack_trim"]);

export class BoardTraceJob extends Schema.Class<BoardTraceJob>("BoardTraceJob")({
  woNo: Schema.Int,
  use: TraceUse,
  /** Issued net of returns, in pounds for rolls; null for rack trim, which is not counted. */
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

/** For a recall. */
export class BoardTrace extends Schema.Class<BoardTrace>("BoardTrace")({
  poRef: Schema.String,
  /** In RL One with that number, when there is one. */
  poNo: Schema.NullOr(PositiveInt),
  supplierCode: Schema.NullOr(Schema.String),
  supplierName: Schema.NullOr(Schema.String),
  jobs: Schema.Array(BoardTraceJob),
  inStock: Schema.Array(BoardLot),
  movedToTrim: Schema.Array(TrimMove),
}) {}

/** The trimmed sheets: grade (board material), size and count. */
const trimSheets = {
  materialId: RowId,
  width16ths: Sixteenths.check(atMost("sixteenths")).check(Schema.isGreaterThan(0)),
  length16ths: Sixteenths.check(atMost("sixteenths")).check(Schema.isGreaterThan(0)),
  quantity: PositiveInt.check(atMost("quantity")),
};

export const MoveToTrimInput = Schema.Struct({
  source: TrimSource,
  /** With `job`: whose leftover sheets these are. */
  woNo: Schema.optionalKey(PositiveInt),
  /** With `stock`: the stock board taken out to trim. */
  fromPartId: Schema.optionalKey(RowId),
  /**
   * With `stock`: the PO lot to take it from (null = the PO unknown lot); omit to take free sheets
   * oldest PO first.
   */
  fromPoRef: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /**
   * Full sheets the trim was cut from, default `quantity`: taken out of stock for `stock`, and for
   * `job` no longer with the job, so reconciling it does not return them as well.
   */
  fromQuantity: Schema.optionalKey(Positive.check(atMost("quantity"))),
  ...trimSheets,
  /**
   * The PO the sheets were first bought on; null or "unknown" = not known. Omitted on stock board:
   * the PO of the lot taken from (one PO only).
   */
  poRef: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** Required for stock board, which is written off. */
  reason: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
  /** Under the cut-off or the minimum sheet is refused otherwise. */
  acceptBelowCutOff: Schema.optionalKey(Schema.Boolean),
});
export type MoveToTrimInput = typeof MoveToTrimInput.Type;

export const AddTrimLotInput = Schema.Struct({
  ...trimSheets,
  /** Null or "unknown" = not known. */
  poRef: Schema.NullOr(Schema.String.check(Schema.isMaxLength(40))),
  /** "Opening count", "Found on floor". */
  reason: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500)),
  /** As on `MoveToTrimInput`. */
  acceptBelowCutOff: Schema.optionalKey(Schema.Boolean),
});
export type AddTrimLotInput = typeof AddTrimLotInput.Type;

export class BoardLotRpcs extends RpcGroup.make(
  /**
   * Oldest first. With `woNo`, only free lots and those held for that job: what can be issued to
   * it.
   */
  Rpc.make("listBoardLots", {
    payload: {
      partId: Schema.optionalKey(RowId),
      woNo: Schema.optionalKey(PositiveInt),
      trimOnly: Schema.optionalKey(Schema.Boolean),
    },
    success: Schema.Array(BoardLot),
  }),
  /**
   * Recall tracing, from the PO number on the supplier's load tag to every job and customer order
   * that used its sheets.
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
   * A job's leftovers leave the job's cost as it is (not a return). Stock board is taken out of its
   * stock and its cost written off.
   */
  Rpc.make("moveToTrim", {
    payload: MoveToTrimInput,
    success: TrimMove,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed, InsufficientStock]),
  }),
  /**
   * Trim that was never on a job or in stock in RL One: nothing is taken from a job or stock board,
   * and nothing is written off.
   */
  Rpc.make("addTrimLot", {
    payload: AddTrimLotInput,
    success: TrimMove,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
  /**
   * For a tracked lot run down to a few sheets: clears the count (a `trim` movement; trim is at $0,
   * so nothing is written off). Free sheets only.
   */
  Rpc.make("moveTrimToRack", {
    payload: { partId: RowId, poRef: Schema.NullOr(Schema.String) },
    success: Schema.Struct({ sheets: Schema.Number }),
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** Lots added by hand too, newest first: all, or from one job. */
  Rpc.make("listTrimMoves", {
    payload: { woNo: Schema.optionalKey(PositiveInt) },
    success: Schema.Array(TrimMove),
  }),
  Rpc.make("getJobTrim", {
    payload: { woNo: PositiveInt },
    success: JobTrim,
    error: NotFound,
  }),
  /**
   * The job ran (all or partly) on uncounted rack trim, from this PO (null or "unknown" = not
   * known). No stock moves and no cost; the job no longer shows as waiting for board. Marking the
   * same PO twice keeps one.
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
