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
 * Stocktakes: freeze a count list of what the books say is on hand (per part and location),
 * count it on phones and tablets (several counters at once, scanning or typing part codes
 * and pallet numbers), see the variances, then post every adjustment in one step.
 */

/** `counting` until a supervisor posts the adjustments or cancels the count. */
export const StocktakeStatus = Schema.Literals(stocktakeStatuses);
export type StocktakeStatus = typeof StocktakeStatus.Type;

/**
 * What a stocktake counts: `finished` = finished spec parts (customer stock), `material` =
 * board, rolls and other bought-in parts, `all` = both.
 */
export const StocktakeScope = Schema.Literals(stocktakeScopes);
export type StocktakeScope = typeof StocktakeScope.Type;

const stocktakeFields = {
  /** The stocktake number. */
  id: RowId,
  description: Schema.String,
  scope: StocktakeScope,
  /** Only this location is counted; `null` = every location. */
  locationCode: Schema.NullOr(Schema.String),
  /** Only this customer's finished parts are counted; `null` = every customer. */
  customerCode: Schema.NullOr(Schema.String),
  status: StocktakeStatus,
  /** When the count list (book quantities) was frozen. */
  frozenAt: Schema.Date,
  createdBy: Schema.NullOr(Schema.String),
  postedAt: Schema.NullOr(Schema.Date),
  postedBy: Schema.NullOr(Schema.String),
  lineCount: Schema.Int,
  /** Lines with at least one count. */
  countedLines: Schema.Int,
  /** Lines with a variance (see `StocktakeLine.variance`). */
  varianceLines: Schema.Int,
  /** Sum of counted lines' variance value: what posting moves the stock value by. */
  varianceValue: Schema.Number,
  /** Value of the frozen book quantities. */
  bookValue: Schema.Number,
  /**
   * Value of the stock counted (the `PCKp029`/`PCKp030` valuation): each counted line's count
   * at its book unit cost. Lines nobody counted add nothing.
   */
  countedValue: Schema.Number,
  /** People who have entered counts. */
  counters: Schema.Int,
  /**
   * Count sheets the list is split into (`PCKp020`/`PCKp021` sheet numbers): each location
   * starts a new sheet, and a sheet holds at most `linesPerSheet` lines.
   */
  sheets: Schema.Int,
  /** Lines on a full count sheet; `null` = the list is one sheet per location. */
  linesPerSheet: Schema.NullOr(Schema.Int),
};

/** A stocktake with its progress. */
export class Stocktake extends Schema.Class<Stocktake>("Stocktake")(stocktakeFields) {}

/** One line of the count list: a part at a location. */
export class StocktakeLine extends Schema.Class<StocktakeLine>("StocktakeLine")({
  id: RowId,
  partId: RowId,
  partNo: Schema.String,
  kind: StockPartKind,
  description: Schema.String,
  /** A board sheet's size, in sixteenths of an inch; `null` for anything else. */
  width16ths: Schema.NullOr(Schema.Int),
  length16ths: Schema.NullOr(Schema.Int),
  unitCode: Schema.String,
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  /** The customer's own reference for the item, on a finished part; `null` with none. */
  customerRef: Schema.NullOr(Schema.String),
  locationCode: Schema.String,
  /** The count sheet the line is on; `null` for stock found off the frozen list. */
  sheetNo: Schema.NullOr(Schema.Int),
  /** Frozen book quantity: the stock on the part's open pallets at this location. */
  bookQty: Schema.Number,
  /** Stock there now; differs from the book when stock moved during the count. */
  currentQty: Schema.Number,
  /**
   * Stock moved here after the line was counted (after its first count; after the freeze, for a
   * line nobody has counted), so its count may be out of date: posting asks about it. `null`
   * when none did, or the stocktake is no longer counting.
   */
  movedSince: Schema.NullOr(
    Schema.Struct({
      /** The stock here just before it moved. */
      before: Schema.Number,
      /** When it last moved. */
      at: Schema.Date,
    }),
  ),
  /** Sum of the counts entered; `null` = not counted yet. */
  countedQty: Schema.NullOr(Schema.Number),
  /** Number of counts entered (one per scan or entry). */
  counts: Schema.Int,
  /**
   * Pallets the books have here that posting would empty: the line was counted pallet by pallet
   * and these were not. 0 when nothing is counted yet, some was counted by part number, or the
   * stocktake is no longer counting.
   */
  missedPallets: Schema.Int,
  /**
   * What posting moves stock by: while counting `countedQty - currentQty` (posting goes from
   * the stock there now, not the frozen book), once posted `postedDelta`, and on a cancelled
   * stocktake `countedQty - bookQty`. `null` = not counted yet.
   */
  variance: Schema.NullOr(Schema.Number),
  /** Book unit cost: the average cost of the frozen pallets, or the part's cost. */
  unitCost: Schema.Number,
  /** Value of the stock counted: `countedQty` at `unitCost`. `null` = not counted yet. */
  countedValue: Schema.NullOr(Schema.Number),
  /**
   * What posting moves, or moved, the stock value by: each pallet it changes at that pallet's
   * own cost, so it can differ from `variance` at `unitCost`. `null` = not counted yet.
   */
  varianceValue: Schema.NullOr(Schema.Number),
  lastCountedAt: Schema.NullOr(Schema.Date),
  lastCountedBy: Schema.NullOr(Schema.String),
  /** Added by a counter who found stock that was not on the frozen list. */
  addedDuringCount: Schema.Boolean,
  /** The stock change posting made; `null` until posted. */
  postedDelta: Schema.NullOr(Schema.Number),
}) {}

/** A stocktake with its count list. */
export class StocktakeDetail extends Schema.Class<StocktakeDetail>("StocktakeDetail")({
  ...stocktakeFields,
  lines: Schema.Array(StocktakeLine),
}) {}

/**
 * One stocktake a part was counted on, at one location: the part's stocktake history
 * (`PCKt001sa`). A count that agreed with stock moves nothing, so this is the only record of it.
 */
export class PartStocktake extends Schema.Class<PartStocktake>("PartStocktake")({
  /** The count list line. */
  lineId: RowId,
  /** The stocktake number. */
  stocktakeId: RowId,
  description: Schema.String,
  status: StocktakeStatus,
  /** When the count list (book quantities) was frozen. */
  frozenAt: Schema.Date,
  postedAt: Schema.NullOr(Schema.Date),
  postedBy: Schema.NullOr(Schema.String),
  locationCode: Schema.String,
  /** Frozen book quantity. */
  bookQty: Schema.Number,
  /** Sum of the counts entered; `null` = not counted. */
  countedQty: Schema.NullOr(Schema.Number),
  /**
   * As `StocktakeLine.variance`: what posting moves, or moved, stock by. `null` = not counted,
   * unless posting counted the uncounted line as zero.
   */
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
  /** What was scanned or typed (a part code or pallet number), or "" when picked from the list. */
  scannedCode: Schema.String,
  countedBy: Schema.NullOr(Schema.String),
  /** True when the signed-in user entered it. */
  mine: Schema.Boolean,
  countedAt: Schema.Date,
}) {}

/** A pallet the books have on a line of the count list, for the printed count sheets. */
export class StocktakePallet extends Schema.Class<StocktakePallet>("StocktakePallet")({
  lineId: RowId,
  palletId: RowId,
  quantity: Schema.Number,
}) {}

/** A recorded count and its line's new totals. */
export class StocktakeCountResult extends Schema.Class<StocktakeCountResult>(
  "StocktakeCountResult",
)({
  line: StocktakeLine,
  count: StocktakeCount,
}) {}

/** A count already entered, as whoever counts the same stock again is shown it. */
export const EarlierCount = Schema.Struct({
  /** The count. */
  id: RowId,
  /** The pallet it was made by; `null` when it was counted by part number. */
  palletId: Schema.NullOr(RowId),
  quantity: Schema.Number,
  countedBy: Schema.NullOr(Schema.String),
  countedAt: Schema.Date,
});
export type EarlierCount = typeof EarlierCount.Type;

/**
 * What is being counted has a count on this stocktake: the same pallet, or the same part at the
 * same location by part number, or by part number what was counted by pallet (or the other way
 * round). Nothing is saved until the counter, shown `earlier`, says whether the new count
 * replaces those or adds to them (`ifCounted`, with their ids in `countsSeen`).
 */
export class AlreadyCounted extends Schema.TaggedError<AlreadyCounted>()("AlreadyCounted", {
  /** The pallet being counted; `null` when counting by part number. */
  palletId: Schema.NullOr(RowId),
  lineId: RowId,
  partNo: Schema.String,
  locationCode: Schema.String,
  /** The counts the new one may double, oldest first. */
  earlier: Schema.Array(EarlierCount),
}) {}

/**
 * The pallet counted is in another location by the books. Nothing is saved until the counter says
 * whether it is moved to where they are counting (a move in the books, not a loss there and a gain
 * here) or counted where the books have it (`elsewhere.act`).
 */
export class PalletElsewhere extends Schema.TaggedError<PalletElsewhere>()("PalletElsewhere", {
  palletId: RowId,
  partNo: Schema.String,
  /** Where the books have it, and how many on it: 0 for a pallet they have as empty. */
  locationCode: Schema.String,
  quantity: Schema.Number,
  /** Where it was counted. */
  at: Schema.String,
  /** It can be counted where the books have it: this stocktake counts that location too. */
  canLeave: Schema.Boolean,
}) {}

/** Another stocktake still being counted, and how many lines of a new one it already has. */
export const OpenStocktake = Schema.Struct({
  id: RowId,
  description: Schema.String,
  lines: Schema.Int,
});
export type OpenStocktake = typeof OpenStocktake.Type;

/**
 * Some of the stock to freeze is on other stocktakes still being counted. Nothing is frozen;
 * `leaveOutCounting` freezes the rest.
 */
export class StocktakeOverlap extends Schema.TaggedError<StocktakeOverlap>()("StocktakeOverlap", {
  /** Lines the whole count list would have, those counted elsewhere included. */
  lineCount: Schema.Int,
  open: Schema.Array(OpenStocktake),
}) {}

/** One row of an imported count file. */
export const StocktakeImportRow = Schema.Struct({
  code: Schema.String,
  quantity: NonNegative.check(atMost("quantity")),
  locationCode: Schema.optionalKey(Code),
  /**
   * The quantity is the line's whole count, as in the exported count list, not one more pallet
   * or stack: refused when the line is already counted, which would count it twice.
   */
  wholeLine: Schema.optionalKey(Schema.Boolean),
  /** With the import's `ifCounted`: the earlier counts the choice was made about. */
  countsSeen: Schema.optionalKey(Schema.Array(RowId)),
});
export type StocktakeImportRow = typeof StocktakeImportRow.Type;

/** A row of a file for stock counted before the file was imported. */
export const CountedImportRow = Schema.Struct({
  /** The row's place in the rows sent, from 1. */
  row: Schema.Int,
  code: Schema.String,
  quantity: Schema.Number,
  partNo: Schema.String,
  locationCode: Schema.String,
  /** The counts the row may double, oldest first. */
  earlier: Schema.Array(EarlierCount),
  /**
   * One of them is this very row: the same number scanned with the same quantity, so the file,
   * or this part of it, was most likely imported before.
   */
  sameRow: Schema.Boolean,
});
export type CountedImportRow = typeof CountedImportRow.Type;

/**
 * What an import did: rows recorded, each refused row with its reason, and the rows for stock
 * already counted, which wait for a choice (`ifCounted`).
 */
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

/** Stocktakes. */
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
  /** The pallets with stock on a stocktake's lines now, in number order. */
  Rpc.make("listStocktakePallets", {
    payload: { id: RowId },
    success: Schema.Array(StocktakePallet),
  }),
  /** The stocktakes a part was counted on, newest first: one row per stocktake and location. */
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
       * Split the count list into numbered count sheets of at most this many lines (each
       * location starts a new sheet), to hand a sheet to each counter. Omit for one sheet per
       * location.
       */
      linesPerSheet: Schema.optionalKey(
        PositiveInt.pipe(Schema.check(Schema.isLessThanOrEqualTo(500))),
      ),
      /** Leave out the lines another open stocktake is counting, instead of refusing. */
      leaveOutCounting: Schema.optionalKey(Schema.Boolean),
    },
    success: StocktakeDetail,
    /** StocktakeOverlap: a part and location is on one open stocktake at a time. */
    error: Schema.Union([UnknownReference, ValidationFailed, StocktakeOverlap, NotFound]),
  }),
  Rpc.make("recordStocktakeCount", {
    payload: {
      stocktakeId: RowId,
      /** A scanned or typed part number or pallet number. Give this or `lineId`. */
      code: Schema.optionalKey(Schema.String),
      /** A line picked from the count list. */
      lineId: Schema.optionalKey(RowId),
      /**
       * Where the counter is. Picks the line when a part is listed at several locations, and
       * is where found stock is put. Ignored for a pallet number (the pallet has one).
       */
      locationCode: Schema.optionalKey(Code),
      /** Added to the line's count: count each pallet or stack as you go. */
      quantity: NonNegative.check(atMost("quantity")),
      /**
       * It has a count already (`AlreadyCounted`): take this one instead of the earlier ones,
       * or as well.
       */
      ifCounted: Schema.optionalKey(Schema.Literals(["replace", "add"])),
      /**
       * The earlier counts `ifCounted` was answered about. When they are no longer the ones
       * there, because somebody counted meanwhile, it asks again.
       */
      countsSeen: Schema.optionalKey(Schema.Array(RowId)),
      /**
       * The part is on the count list at another location, and was found at this one too.
       * Without it, such a count is refused (`ValidationFailed`): it is more often the wrong
       * location than stock in two places.
       */
      foundHere: Schema.optionalKey(Schema.Boolean),
      /**
       * For a pallet number: the location being counted, and what to do when the books have the
       * pallet in another. `ask` refuses it (`PalletElsewhere`); `move` moves it here and counts
       * it; `leave` counts it where the books have it, as leaving this out does.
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
   * A whole file of counts in one save. Several rows for one part are several stacks and add up;
   * rows for stock counted before this import come back in `counted` until `ifCounted` says what
   * to do with them.
   */
  Rpc.make("importStocktakeCounts", {
    payload: {
      stocktakeId: RowId,
      rows: Schema.Array(StocktakeImportRow),
      /** For rows whose stock is already counted: take them instead of those counts, or as well. */
      ifCounted: Schema.optionalKey(Schema.Literals(["replace", "add"])),
    },
    success: StocktakeImportResult,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("listStocktakeCounts", {
    payload: {
      stocktakeId: RowId,
      lineId: Schema.optionalKey(RowId),
      /** Only the signed-in user's counts. */
      mine: Schema.optionalKey(Schema.Boolean),
      ...Paging,
    },
    success: Schema.Array(StocktakeCount),
  }),
  /** Correct how many a count says. Its time stays, as the stock was counted then. */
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
      /** Treat lines nobody counted as counted at 0. Otherwise they are left as they are. */
      zeroUncounted: Schema.optionalKey(Schema.Boolean),
      /**
       * The lines whose stock moved after they were counted (`StocktakeLine.movedSince`) that
       * the count is right for all the same, one by one, each with the stock there that was
       * looked at. Posting sets stock to the count, so a count taken before a movement would
       * undo it: posting refuses (`InvalidState`) while such a line is not here, or its stock
       * has moved again.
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
