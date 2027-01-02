import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  AccountCode,
  atMost,
  Code,
  InvalidState,
  NonNegative,
  NotFound,
  Paging,
  PositiveInt,
  RowId,
  UnknownReference,
  ValidationFailed,
} from "./Common.ts";
import { stocktakeScopes, stocktakeStatuses } from "./literals.ts";
import { StockPartKind } from "./Stock.ts";

/**
 * Stocktakes freeze a count list of what the books say is on hand (per part and location), are
 * counted on phones and tablets by several people at once, then post every adjustment in one step.
 */

/** `counting` until a supervisor posts the adjustments or cancels the count. */
export const StocktakeStatus = Schema.Literals(stocktakeStatuses);
export type StocktakeStatus = typeof StocktakeStatus.Type;

/** `finished` = customer stock, `material` = board, rolls and other bought-in parts. */
export const StocktakeScope = Schema.Literals(stocktakeScopes);
export type StocktakeScope = typeof StocktakeScope.Type;

const stocktakeFields = {
  id: RowId,
  description: Schema.String,
  scope: StocktakeScope,
  /** `null` = every location. */
  locationCode: Schema.NullOr(Schema.String),
  /** `null` = every customer; only finished parts are a customer's. */
  customerCode: Schema.NullOr(Schema.String),
  status: StocktakeStatus,
  /** The count list, with the book quantities. */
  frozenAt: Schema.Date,
  createdBy: Schema.NullOr(Schema.String),
  postedAt: Schema.NullOr(Schema.Date),
  postedBy: Schema.NullOr(Schema.String),
  lineCount: Schema.Int,
  countedLines: Schema.Int,
  /** `StocktakeLine.variance`. */
  varianceLines: Schema.Int,
  /** What posting moves the stock value by. */
  varianceValue: Schema.Number,
  /** Of the frozen book quantities. */
  bookValue: Schema.Number,
  /**
   * The `PCKp029`/`PCKp030` valuation: each count at its book unit cost. Lines nobody counted add
   * nothing.
   */
  countedValue: Schema.Number,
  /** People who have entered counts. */
  counters: Schema.Int,
  /**
   * Count sheets (`PCKp020`/`PCKp021`): each location starts a new one, and a sheet holds at most
   * `linesPerSheet` lines.
   */
  sheets: Schema.Int,
  /** `null` = one sheet per location. */
  linesPerSheet: Schema.NullOr(Schema.Int),
};

export class Stocktake extends Schema.Class<Stocktake>("Stocktake")(stocktakeFields) {}

export class StocktakeLine extends Schema.Class<StocktakeLine>("StocktakeLine")({
  id: RowId,
  partId: RowId,
  partNo: Schema.String,
  kind: StockPartKind,
  description: Schema.String,
  /** Sixteenths of an inch; `null` for anything but a board sheet. */
  width16ths: Schema.NullOr(Schema.Int),
  length16ths: Schema.NullOr(Schema.Int),
  unitCode: Schema.String,
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  /** The customer's own, on a finished part. */
  customerRef: Schema.NullOr(Schema.String),
  locationCode: Schema.String,
  /** `null` for stock found off the frozen list. */
  sheetNo: Schema.NullOr(Schema.Int),
  /** Frozen: on the part's open pallets at this location. */
  bookQty: Schema.Number,
  /** Differs from the book when stock moved during the count. */
  currentQty: Schema.Number,
  /**
   * Stock moved here after the line's first count (after the freeze, for a line nobody has
   * counted), so its count may be out of date: posting asks about it. `null` when none did, or the
   * stocktake is no longer counting.
   */
  movedSince: Schema.NullOr(
    Schema.Struct({
      /** Just before it moved. */
      before: Schema.Number,
      /** The last time. */
      at: Schema.Date,
    }),
  ),
  /** `null` = not counted yet. */
  countedQty: Schema.NullOr(Schema.Number),
  /** One per scan or entry. */
  counts: Schema.Int,
  /**
   * Pallets in the books here that posting would empty: the line was counted pallet by pallet and
   * these were not. 0 when none is counted yet, some was counted by part number, or the stocktake
   * is no longer counting.
   */
  missedPallets: Schema.Int,
  /**
   * While counting, `countedQty - currentQty` (posting goes from the stock there now, not the
   * frozen book); once posted, `postedDelta`; cancelled, `countedQty - bookQty`. `null` = not
   * counted yet.
   */
  variance: Schema.NullOr(Schema.Number),
  /** The average cost of the frozen pallets, or the part's cost. */
  unitCost: Schema.Number,
  /** `countedQty` at `unitCost`. */
  countedValue: Schema.NullOr(Schema.Number),
  /**
   * What posting moves, or moved, the stock value by: each pallet at its own cost, so it can differ
   * from `variance` at `unitCost`. `null` = not counted yet.
   */
  varianceValue: Schema.NullOr(Schema.Number),
  lastCountedAt: Schema.NullOr(Schema.Date),
  lastCountedBy: Schema.NullOr(Schema.String),
  /** Found stock that was not on the frozen list. */
  addedDuringCount: Schema.Boolean,
  /** `null` until posted. */
  postedDelta: Schema.NullOr(Schema.Number),
}) {}

export class StocktakeDetail extends Schema.Class<StocktakeDetail>("StocktakeDetail")({
  ...stocktakeFields,
  lines: Schema.Array(StocktakeLine),
}) {}

/**
 * A part's stocktake history at one location (`PCKt001sa`). A count that agreed with stock moves
 * nothing, so this is the only record of it.
 */
export class PartStocktake extends Schema.Class<PartStocktake>("PartStocktake")({
  lineId: RowId,
  stocktakeId: RowId,
  description: Schema.String,
  status: StocktakeStatus,
  frozenAt: Schema.Date,
  postedAt: Schema.NullOr(Schema.Date),
  postedBy: Schema.NullOr(Schema.String),
  locationCode: Schema.String,
  bookQty: Schema.Number,
  /** `null` = not counted. */
  countedQty: Schema.NullOr(Schema.Number),
  /** As `StocktakeLine.variance`; not null when posting counted the uncounted line as zero. */
  variance: Schema.NullOr(Schema.Number),
  lastCountedAt: Schema.NullOr(Schema.Date),
  lastCountedBy: Schema.NullOr(Schema.String),
}) {}

/** One count entered against a line. */
export class StocktakeCount extends Schema.Class<StocktakeCount>("StocktakeCount")({
  id: RowId,
  stocktakeId: RowId,
  lineId: RowId,
  partNo: Schema.String,
  locationCode: Schema.String,
  quantity: Schema.Number,
  /** A part code or pallet number, or "" when picked from the list. */
  scannedCode: Schema.String,
  countedBy: Schema.NullOr(Schema.String),
  /** The signed-in user entered it. */
  mine: Schema.Boolean,
  countedAt: Schema.Date,
}) {}

/** For the printed count sheets. */
export class StocktakePallet extends Schema.Class<StocktakePallet>("StocktakePallet")({
  lineId: RowId,
  palletId: RowId,
  quantity: Schema.Number,
}) {}

export class StocktakeCountResult extends Schema.Class<StocktakeCountResult>(
  "StocktakeCountResult",
)({
  line: StocktakeLine,
  count: StocktakeCount,
}) {}

/** Shown to whoever counts the same stock again. */
export const EarlierCount = Schema.Struct({
  id: RowId,
  /** `null` when it was counted by part number. */
  palletId: Schema.NullOr(RowId),
  quantity: Schema.Number,
  countedBy: Schema.NullOr(Schema.String),
  countedAt: Schema.Date,
});

/**
 * The same pallet, or the same part at the same location, has a count on this stocktake (by pallet
 * or by part number, either way round). Nothing is saved until the counter says whether the new
 * count replaces `earlier` or adds to them (`ifCounted`, with their ids in `countsSeen`).
 */
export class AlreadyCounted extends Schema.TaggedError<AlreadyCounted>()("AlreadyCounted", {
  /** `null` when counting by part number. */
  palletId: Schema.NullOr(RowId),
  lineId: RowId,
  partNo: Schema.String,
  locationCode: Schema.String,
  /** The counts the new one may double, oldest first. */
  earlier: Schema.Array(EarlierCount),
}) {}

/**
 * The books have the pallet in another location. Nothing is saved until the counter says whether it
 * is moved to where they are counting (not a loss there and a gain here) or counted where the books
 * have it (`elsewhere.act`).
 */
export class PalletElsewhere extends Schema.TaggedError<PalletElsewhere>()("PalletElsewhere", {
  palletId: RowId,
  partNo: Schema.String,
  /** By the books; 0 for a pallet they have as empty. */
  locationCode: Schema.String,
  quantity: Schema.Number,
  /** Where it was counted. */
  at: Schema.String,
  /** This stocktake counts that location too. */
  canLeave: Schema.Boolean,
}) {}

/** Still being counted, with the lines of a new one it already has. */
export const OpenStocktake = Schema.Struct({
  id: RowId,
  description: Schema.String,
  lines: Schema.Int,
});

/** Nothing is frozen; `leaveOutCounting` freezes the rest. */
export class StocktakeOverlap extends Schema.TaggedError<StocktakeOverlap>()("StocktakeOverlap", {
  /** Of the whole count list, those counted elsewhere included. */
  lineCount: Schema.Int,
  open: Schema.Array(OpenStocktake),
}) {}

export const StocktakeImportRow = Schema.Struct({
  code: Schema.String,
  quantity: NonNegative.check(atMost("quantity")),
  locationCode: Schema.optionalKey(Code),
  /**
   * The line's whole count, not one more pallet or stack: refused when the line is already counted,
   * which would count it twice.
   */
  wholeLine: Schema.optionalKey(Schema.Boolean),
  /** With the import's `ifCounted`: the counts it was answered about. */
  countsSeen: Schema.optionalKey(Schema.Array(RowId)),
});
export type StocktakeImportRow = typeof StocktakeImportRow.Type;

/** Its stock was counted before the file was imported. */
export const CountedImportRow = Schema.Struct({
  /** In the rows sent, from 1. */
  row: Schema.Int,
  code: Schema.String,
  quantity: Schema.Number,
  partNo: Schema.String,
  locationCode: Schema.String,
  earlier: Schema.Array(EarlierCount),
  /**
   * The same number scanned with the same quantity is there already, so the file was most likely
   * imported before.
   */
  sameRow: Schema.Boolean,
});
export type CountedImportRow = typeof CountedImportRow.Type;

/** `counted` rows wait for a choice (`ifCounted`). */
export class StocktakeImportResult extends Schema.Class<StocktakeImportResult>(
  "StocktakeImportResult",
)({
  recorded: Schema.Int,
  rejected: Schema.Array(
    Schema.Struct({ row: Schema.Int, code: Schema.String, message: Schema.String }),
  ),
  /** Not recorded, and not refused: send these again with `ifCounted`, or leave them. */
  counted: Schema.Array(CountedImportRow),
}) {}

export class StocktakeRpcs extends RpcGroup.make(
  Rpc.make("listStocktakes", {
    payload: { status: Schema.optionalKey(StocktakeStatus), ...Paging },
    success: Schema.Array(Stocktake),
  }),
  Rpc.make("getStocktake", {
    payload: { id: RowId },
    success: StocktakeDetail,
    error: NotFound,
  }),
  /** With stock on them now, in number order. */
  Rpc.make("listStocktakePallets", {
    payload: { id: RowId },
    success: Schema.Array(StocktakePallet),
  }),
  /** Newest first, one row per stocktake and location. */
  Rpc.make("listPartStocktakes", {
    payload: { partId: RowId, ...Paging },
    success: Schema.Array(PartStocktake),
  }),
  Rpc.make("createStocktake", {
    payload: {
      description: Schema.optionalKey(Schema.String),
      scope: StocktakeScope,
      locationCode: Schema.optionalKey(Code),
      /** Finished or all scopes only. */
      customerCode: Schema.optionalKey(AccountCode),
      /**
       * Lines on a count sheet at most, to hand a sheet to each counter. Omit for one sheet per
       * location.
       */
      linesPerSheet: Schema.optionalKey(PositiveInt.check(Schema.isLessThanOrEqualTo(500))),
      /** Lines another open stocktake is counting, instead of refusing. */
      leaveOutCounting: Schema.optionalKey(Schema.Boolean),
    },
    success: StocktakeDetail,
    /** StocktakeOverlap: a part and location is on one open stocktake at a time. */
    error: Schema.Union([UnknownReference, ValidationFailed, StocktakeOverlap, NotFound]),
  }),
  Rpc.make("recordStocktakeCount", {
    payload: {
      stocktakeId: RowId,
      /** A part or pallet number. Give this or `lineId`. */
      code: Schema.optionalKey(Schema.String),
      lineId: Schema.optionalKey(RowId),
      /**
       * Where the counter is. Picks the line when a part is at several locations, and is where
       * found stock is put. Ignored for a pallet number.
       */
      locationCode: Schema.optionalKey(Code),
      /** Added to the line's count: count each pallet or stack as you go. */
      quantity: NonNegative.check(atMost("quantity")),
      /** After `AlreadyCounted`: instead of the earlier counts, or as well. */
      ifCounted: Schema.optionalKey(Schema.Literals(["replace", "add"])),
      /**
       * The counts `ifCounted` was answered about. It asks again when somebody has counted
       * meanwhile.
       */
      countsSeen: Schema.optionalKey(Schema.Array(RowId)),
      /**
       * The part is on the list at another location, and was found here too. Without it such a
       * count is refused (`ValidationFailed`): it is more often the wrong location.
       */
      foundHere: Schema.optionalKey(Schema.Boolean),
      /**
       * For a pallet number: the location being counted, and what to do when the books have it in
       * another. `ask` refuses it (`PalletElsewhere`); `move` moves it here and counts it; `leave`
       * counts it where the books have it, as leaving this out does.
       */
      elsewhere: Schema.optionalKey(
        Schema.Struct({ at: Code, act: Schema.Literals(["ask", "move", "leave"]) }),
      ),
    },
    success: StocktakeCountResult,
    error: Schema.Union([
      NotFound,
      InvalidState,
      ValidationFailed,
      UnknownReference,
      AlreadyCounted,
      PalletElsewhere,
    ]),
  }),
  /**
   * One save. Several rows for one part are several stacks and add up; rows for stock counted
   * before come back in `counted` until `ifCounted` is given.
   */
  Rpc.make("importStocktakeCounts", {
    payload: {
      stocktakeId: RowId,
      rows: Schema.Array(StocktakeImportRow),
      /** As on `recordStocktakeCount`. */
      ifCounted: Schema.optionalKey(Schema.Literals(["replace", "add"])),
    },
    success: StocktakeImportResult,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("listStocktakeCounts", {
    payload: {
      stocktakeId: RowId,
      lineId: Schema.optionalKey(RowId),
      /** The signed-in user's. */
      mine: Schema.optionalKey(Schema.Boolean),
      ...Paging,
    },
    success: Schema.Array(StocktakeCount),
  }),
  /** Its time stays, as the stock was counted then. */
  Rpc.make("changeStocktakeCount", {
    payload: { id: RowId, quantity: NonNegative.check(atMost("quantity")) },
    success: StocktakeCount,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("deleteStocktakeCount", {
    payload: { id: RowId },
    success: Schema.Void,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("postStocktake", {
    payload: {
      id: RowId,
      /** Otherwise lines nobody counted are left as they are. */
      zeroUncounted: Schema.optionalKey(Schema.Boolean),
      /**
       * Lines whose count is right though their stock moved after it (`StocktakeLine.movedSince`),
       * each with the stock there that was looked at. Posting sets stock to the count, so a count
       * taken before a movement would undo it: posting refuses (`InvalidState`) while such a line
       * is not here, or its stock has moved again.
       */
      confirmMoved: Schema.optionalKey(
        Schema.Array(Schema.Struct({ lineId: RowId, currentQty: Schema.Number })),
      ),
    },
    success: StocktakeDetail,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("cancelStocktake", {
    payload: { id: RowId },
    success: StocktakeDetail,
    error: Schema.Union([NotFound, InvalidState]),
  }),
).middleware(Authentication) {}
