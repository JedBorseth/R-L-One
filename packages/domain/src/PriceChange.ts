import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  AccountCode,
  Code,
  InvalidState,
  IsoDate,
  NonNegative,
  NonNegativeInt,
  NotFound,
  PositiveInt,
  RowId,
  ValidationFailed,
  within,
} from "./Common.ts";
import { MachineCode } from "./Estimating.ts";
import { ItemNo } from "./ItemNumber.ts";
import { PriceIncreaseRounding } from "./Quote.ts";
import { SpecStatus } from "./Spec.ts";

/**
 * Bulk price changes and recosting (OrderlineBOX's Special Routines PCKs010, PCKs008, and
 * the recost actions of PCKm007 and WIPm002). Each works on the tables RL One's pricing
 * actually reads, and records who ran it, when, why and every value it replaced:
 *
 * - **Supplier price changes** move a supplier's purchase prices (its supplier materials'
 *   area price bands, what board purchase orders price from) by a % or an amount per MSF.
 *   Every replacement of a supplier material's bands, one by one or in bulk, is kept in its
 *   price history (PCKm001).
 * - **Spec recosts** cost many specs again on the quote engine from today's price books,
 *   quoting rates and FX, the way `costSpec` costs one (docs/quoting.md, "Costing a spec").
 *   Only versions that can still change are recosted: approved and live specs keep their
 *   prices, which follow customer price increases (docs/departures.md).
 */

// ---------------------------------------------------------------------------------------
// Spec recosts

/**
 * Which specs a recost covers: every costed spec, or those whose route runs on a machine,
 * that are made from a stock board, or of one customer. The limits combine.
 */
export const SpecRecostScope = {
  machineCode: Schema.optionalKey(MachineCode),
  stockBoardPartId: Schema.optionalKey(RowId),
  customerCode: Schema.optionalKey(AccountCode),
};

/** One quantity break of a spec: cost per 1000 and price each, before and after. */
export class SpecRecostBreak extends Schema.Class<SpecRecostBreak>("SpecRecostBreak")({
  quantity: PositiveInt,
  /** Null when the break is new or had no cost. */
  oldCostPer1000: Schema.NullOr(Schema.Number),
  /** Null when the recost drops the break (the saved costing no longer has it). */
  newCostPer1000: Schema.NullOr(Schema.Number),
  oldPriceEach: Schema.NullOr(Schema.Number),
  newPriceEach: Schema.NullOr(Schema.Number),
  /** The price is pinned: it stays and only the cost moves. */
  priceFixed: Schema.Boolean,
}) {}

/** A spec version in a recost's scope. */
export class SpecRecostItem extends Schema.Class<SpecRecostItem>("SpecRecostItem")({
  specNo: ItemNo,
  versionNo: PositiveInt,
  customerCode: AccountCode,
  customerName: Schema.String,
  description: Schema.String,
  status: SpecStatus,
  /** The version can be recosted; otherwise `skipReason` says why not. */
  recostable: Schema.Boolean,
  skipReason: Schema.NullOr(Schema.String),
  /** Empty when skipped. */
  breaks: Schema.Array(SpecRecostBreak),
}) {}

export class SpecRecostPreview extends Schema.Class<SpecRecostPreview>("SpecRecostPreview")({
  /** The scope in words ("Specs that run on ZZM1"). */
  scopeLabel: Schema.String,
  /**
   * The costed versions in scope: recostable ones first, then the skipped ones. A version
   * never costed on the quote engine has no inputs to cost again and is only counted.
   */
  items: Schema.Array(SpecRecostItem),
  notCosted: NonNegativeInt,
}) {}

export class SpecRecostSummary extends Schema.Class<SpecRecostSummary>("SpecRecostSummary")({
  id: RowId,
  scopeLabel: Schema.String,
  reason: Schema.String,
  createdAt: Schema.Date,
  createdBy: Schema.NullOr(Schema.String),
  specCount: NonNegativeInt,
}) {}

/** A recost that was applied, with every break it changed. */
export class SpecRecost extends Schema.Class<SpecRecost>("SpecRecost")({
  id: RowId,
  scopeLabel: Schema.String,
  reason: Schema.String,
  createdAt: Schema.Date,
  createdBy: Schema.NullOr(Schema.String),
  items: Schema.Array(SpecRecostItem),
}) {}

// ---------------------------------------------------------------------------------------
// Supplier price changes

export const SupplierPriceChangeMethod = Schema.Literals(["pct", "amount"]);
export type SupplierPriceChangeMethod = typeof SupplierPriceChangeMethod.Type;

/** An area price band with its price, as a change or the history keeps it. */
export const SupplierPriceBandValue = Schema.Struct({
  fromFt2: NonNegative,
  toFt2: NonNegative,
  pricePerMsf: NonNegative,
});
export type SupplierPriceBandValue = typeof SupplierPriceBandValue.Type;

/**
 * A change to one supplier's purchase prices: by `value` % (`pct`, negative lowers) or by
 * `value` per MSF in the supplier material's currency (`amount`), rounded as a supplier
 * increase rounds (none, or to the nearest, next or previous whole unit). Only active
 * supplier materials whose grade contains `gradeFilter` and, when given, of that flute.
 */
export const SupplierPriceChangeFields = {
  supplierCode: AccountCode,
  method: SupplierPriceChangeMethod,
  value: Schema.Number.check(within("amount")),
  rounding: PriceIncreaseRounding,
  gradeFilter: Schema.optionalKey(Schema.String),
  fluteCode: Schema.optionalKey(Schema.NullOr(Code)),
};

/** What a supplier price change does to one supplier material. */
export class SupplierPriceChangeLine extends Schema.Class<SupplierPriceChangeLine>(
  "SupplierPriceChangeLine",
)({
  supplierMaterialId: RowId,
  grade: Schema.String,
  currencyCode: Code,
  oldBands: Schema.Array(SupplierPriceBandValue),
  newBands: Schema.Array(SupplierPriceBandValue),
}) {}

/** The bands a preview showed for one supplier material, sent back when it is applied. */
export const SupplierPriceChangeSeen = Schema.Struct({
  supplierMaterialId: RowId,
  oldBands: Schema.Array(SupplierPriceBandValue),
});
export type SupplierPriceChangeSeen = typeof SupplierPriceChangeSeen.Type;

export class SupplierPriceChangePreview extends Schema.Class<SupplierPriceChangePreview>(
  "SupplierPriceChangePreview",
)({
  supplierCode: AccountCode,
  supplierName: Schema.String,
  lines: Schema.Array(SupplierPriceChangeLine),
}) {}

export class SupplierPriceChange extends Schema.Class<SupplierPriceChange>("SupplierPriceChange")({
  id: RowId,
  supplierCode: AccountCode,
  supplierName: Schema.String,
  method: SupplierPriceChangeMethod,
  value: Schema.Number,
  rounding: PriceIncreaseRounding,
  gradeFilter: Schema.String,
  fluteCode: Schema.NullOr(Schema.String),
  reason: Schema.String,
  createdAt: Schema.Date,
  createdBy: Schema.NullOr(Schema.String),
  /** Supplier materials whose bands it replaced; 0 while it waits. */
  materials: NonNegativeInt,
  /** The day the new prices start. */
  effectiveDate: IsoDate,
  /** When they were put in; null while the change waits for its day. */
  appliedAt: Schema.NullOr(Schema.Date),
  /** Why it could not be put in on its day; empty otherwise. */
  problem: Schema.String,
}) {}

/** One replacement of a supplier material's price bands: by hand, or by a price change. */
export class SupplierPriceHistoryEntry extends Schema.Class<SupplierPriceHistoryEntry>(
  "SupplierPriceHistoryEntry",
)({
  id: RowId,
  /** Null once the supplier material is deleted. */
  supplierMaterialId: Schema.NullOr(RowId),
  supplierCode: AccountCode,
  grade: Schema.String,
  /** The supplier price change that made it; null for an edit on the materials screen. */
  changeId: Schema.NullOr(RowId),
  /** What the prices are in. */
  currencyCode: Code,
  oldBands: Schema.Array(SupplierPriceBandValue),
  newBands: Schema.Array(SupplierPriceBandValue),
  reason: Schema.String,
  changedAt: Schema.Date,
  changedBy: Schema.NullOr(Schema.String),
}) {}

const Reason = Schema.String.pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(500)));

export class PriceChangeRpcs extends RpcGroup.make(
  /**
   * The specs a recost would cost again, with each break's cost and price before and after
   * (OrderlineBOX PCKs008, PCKm007 Recost, WIPm002 recostspecs). Only the latest version of
   * each current spec is in scope; a version that is approved, live, dead, ordered or never
   * costed on the quote engine is listed as skipped with the reason.
   */
  Rpc.make("previewSpecRecost", {
    payload: SpecRecostScope,
    success: SpecRecostPreview,
    error: NotFound,
  }),
  /**
   * Recosts the chosen specs of the scope that can still be recosted, as `costSpec` does
   * with their saved inputs, and records each break's old and new cost and price with who,
   * when and why. A spec that changed since the preview so it can no longer be recosted is
   * left alone.
   */
  Rpc.make("applySpecRecost", {
    payload: {
      ...SpecRecostScope,
      specNos: Schema.Array(ItemNo).pipe(Schema.check(Schema.isMaxLength(5000))),
      reason: Reason,
    },
    success: SpecRecost,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
  /** Recosts applied, newest first. */
  Rpc.make("listSpecRecosts", {
    payload: {},
    success: Schema.Array(SpecRecostSummary),
  }),
  Rpc.make("getSpecRecost", {
    payload: { id: RowId },
    success: SpecRecost,
    error: NotFound,
  }),

  /** What a supplier price change would set (OrderlineBOX PCKs010), before it is applied. */
  Rpc.make("previewSupplierPriceChange", {
    payload: SupplierPriceChangeFields,
    success: SupplierPriceChangePreview,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
  /**
   * Applies a supplier price change: replaces the bands of every supplier material it covers
   * and keeps each one's old and new bands in its price history, with the reason. With `seen`
   * (the preview's lines) it is refused (`InvalidState`) once any of those prices has moved, so
   * a rise can't go on twice after a lost answer or a colleague's change.
   */
  Rpc.make("applySupplierPriceChange", {
    payload: {
      ...SupplierPriceChangeFields,
      reason: Reason,
      seen: Schema.optionalKey(Schema.Array(SupplierPriceChangeSeen)),
      /**
       * The day the new prices start; default today. Ahead, the change waits, and is worked out
       * from the prices as they are on that day.
       */
      effectiveDate: Schema.optionalKey(IsoDate),
    },
    success: SupplierPriceChange,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /** Drops a supplier price change still waiting for its day. */
  Rpc.make("cancelSupplierPriceChange", {
    payload: { id: RowId },
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** Supplier price changes, applied and waiting, newest first. */
  Rpc.make("listSupplierPriceChanges", {
    payload: { supplierCode: Schema.optionalKey(AccountCode) },
    success: Schema.Array(SupplierPriceChange),
  }),
  /** Supplier materials' price history, newest first: one material, a supplier or a change. */
  Rpc.make("listSupplierPriceHistory", {
    payload: {
      supplierMaterialId: Schema.optionalKey(RowId),
      supplierCode: Schema.optionalKey(AccountCode),
      changeId: Schema.optionalKey(RowId),
    },
    success: Schema.Array(SupplierPriceHistoryEntry),
  }),
).middleware(Authentication) {}

// ---------------------------------------------------------------------------------------
// Deleting specs

/** Whether a spec can be deleted for good, and why not. */
export class SpecDeletionCheck extends Schema.Class<SpecDeletionCheck>("SpecDeletionCheck")({
  specNo: Schema.String,
  /** Null when no such item exists. */
  customerCode: Schema.NullOr(AccountCode),
  customerName: Schema.String,
  description: Schema.String,
  status: Schema.NullOr(SpecStatus),
  versions: NonNegativeInt,
  deletable: Schema.Boolean,
  refusal: Schema.NullOr(Schema.String),
}) {}

/** A spec deleted for good, as the deletion log keeps it. */
export class SpecDeletion extends Schema.Class<SpecDeletion>("SpecDeletion")({
  id: RowId,
  specNo: Schema.String,
  customerCode: AccountCode,
  description: Schema.String,
  versions: NonNegativeInt,
  reason: Schema.String,
  deletedAt: Schema.Date,
  deletedBy: Schema.NullOr(Schema.String),
}) {}

const SpecNos = Schema.Array(Schema.String.pipe(Schema.check(Schema.isMaxLength(20)))).pipe(
  Schema.check(Schema.isMinLength(1), Schema.isMaxLength(500)),
);

export class SpecDeletionRpcs extends RpcGroup.make(
  /**
   * Checks specs for deletion (OrderlineBOX PCKs004). A spec is refused while anything uses
   * it: an order, job, purchase, stock or price list on any version (they all hang on its
   * part), a quote converted to it, a kit that has it as a component, or a price increase
   * that changed its prices.
   */
  Rpc.make("previewSpecDeletion", {
    payload: { specNos: SpecNos },
    success: Schema.Array(SpecDeletionCheck),
  }),
  /**
   * Deletes, for good, the given specs that still pass the check, with every version, break,
   * route step, charge, costing, sample and history entry; each is kept in the deletion log
   * with its rows, who deleted it, when and why. Returns the item numbers deleted.
   */
  Rpc.make("deleteSpecs", {
    payload: { specNos: SpecNos, reason: Reason },
    success: Schema.Array(Schema.String),
  }),
  /** Specs deleted, newest first. */
  Rpc.make("listSpecDeletions", {
    payload: {},
    success: Schema.Array(SpecDeletion),
  }),
).middleware(Authentication) {}
