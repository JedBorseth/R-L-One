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
 * Bulk price changes and recosting (OrderlineBOX's PCKs010, PCKs008, and the recost actions of
 * PCKm007 and WIPm002), each recording who ran it, when, why and every value it replaced. A
 * supplier price change moves a supplier's purchase prices, the area price bands board purchase
 * orders price from; every replacement of them is kept in the price history (PCKm001). A spec
 * recost costs many specs again from today's price books, quoting rates and FX, as `costSpec` does
 * (docs/quoting.md, "Costing a spec"). Approved and live specs keep their prices, which follow
 * customer price increases (docs/departures.md).
 */

/**
 * Every costed spec, or those whose route runs on a machine, that are made from a stock board, or
 * of one customer. The limits combine.
 */
export const SpecRecostScope = {
  machineCode: Schema.optionalKey(MachineCode),
  stockBoardPartId: Schema.optionalKey(RowId),
  customerCode: Schema.optionalKey(AccountCode),
};

export class SpecRecostBreak extends Schema.Class<SpecRecostBreak>("SpecRecostBreak")({
  quantity: PositiveInt,
  /** Null when the break is new or had no cost. */
  oldCostPer1000: Schema.NullOr(Schema.Number),
  /** Null when the recost drops the break (the saved costing no longer has it). */
  newCostPer1000: Schema.NullOr(Schema.Number),
  oldPriceEach: Schema.NullOr(Schema.Number),
  newPriceEach: Schema.NullOr(Schema.Number),
  /** Pinned: the price stays and only the cost moves. */
  priceFixed: Schema.Boolean,
}) {}

export class SpecRecostItem extends Schema.Class<SpecRecostItem>("SpecRecostItem")({
  specNo: ItemNo,
  versionNo: PositiveInt,
  customerCode: AccountCode,
  customerName: Schema.String,
  description: Schema.String,
  status: SpecStatus,
  /** Otherwise `skipReason` says why not. */
  recostable: Schema.Boolean,
  skipReason: Schema.NullOr(Schema.String),
  /** Empty when skipped. */
  breaks: Schema.Array(SpecRecostBreak),
}) {}

export class SpecRecostPreview extends Schema.Class<SpecRecostPreview>("SpecRecostPreview")({
  /** In words ("Specs that run on ZZM1"). */
  scopeLabel: Schema.String,
  /**
   * The costed versions in scope, recostable ones first. A version never costed on the quote engine
   * has no inputs to cost again and is only counted.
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

export class SpecRecost extends Schema.Class<SpecRecost>("SpecRecost")({
  id: RowId,
  scopeLabel: Schema.String,
  reason: Schema.String,
  createdAt: Schema.Date,
  createdBy: Schema.NullOr(Schema.String),
  items: Schema.Array(SpecRecostItem),
}) {}

export const SupplierPriceChangeMethod = Schema.Literals(["pct", "amount"]);
export type SupplierPriceChangeMethod = typeof SupplierPriceChangeMethod.Type;

export const SupplierPriceBandValue = Schema.Struct({
  fromFt2: NonNegative,
  toFt2: NonNegative,
  pricePerMsf: NonNegative,
});
export type SupplierPriceBandValue = typeof SupplierPriceBandValue.Type;

/**
 * By `value` % (`pct`, negative lowers) or by `value` per MSF in the supplier material's currency
 * (`amount`). Only active supplier materials whose grade contains `gradeFilter` and, when given, of
 * that flute.
 */
export const SupplierPriceChangeFields = {
  supplierCode: AccountCode,
  method: SupplierPriceChangeMethod,
  value: Schema.Number.check(within("amount")),
  rounding: PriceIncreaseRounding,
  gradeFilter: Schema.optionalKey(Schema.String),
  fluteCode: Schema.optionalKey(Schema.NullOr(Code)),
};

export class SupplierPriceChangeLine extends Schema.Class<SupplierPriceChangeLine>(
  "SupplierPriceChangeLine",
)({
  supplierMaterialId: RowId,
  grade: Schema.String,
  currencyCode: Code,
  oldBands: Schema.Array(SupplierPriceBandValue),
  newBands: Schema.Array(SupplierPriceBandValue),
}) {}

/** From the preview, sent back when it is applied. */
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
  /** Whose bands it replaced; 0 while it waits. */
  materials: NonNegativeInt,
  /** The new prices start on it. */
  effectiveDate: IsoDate,
  /** Null while the change waits for its day. */
  appliedAt: Schema.NullOr(Schema.Date),
  /** Why it could not be put in on its day; empty otherwise. */
  problem: Schema.String,
}) {}

/** By hand, or by a price change. */
export class SupplierPriceHistoryEntry extends Schema.Class<SupplierPriceHistoryEntry>(
  "SupplierPriceHistoryEntry",
)({
  id: RowId,
  /** Null once the supplier material is deleted. */
  supplierMaterialId: Schema.NullOr(RowId),
  supplierCode: AccountCode,
  grade: Schema.String,
  /** Null for an edit on the materials screen. */
  changeId: Schema.NullOr(RowId),
  /** Of the prices. */
  currencyCode: Code,
  oldBands: Schema.Array(SupplierPriceBandValue),
  newBands: Schema.Array(SupplierPriceBandValue),
  reason: Schema.String,
  changedAt: Schema.Date,
  changedBy: Schema.NullOr(Schema.String),
}) {}

const Reason = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500));

export class PriceChangeRpcs extends RpcGroup.make(
  /**
   * Only the latest version of each current spec is in scope; one that is approved, live, dead,
   * ordered or never costed on the quote engine is listed as skipped with the reason.
   */
  Rpc.make("previewSpecRecost", {
    payload: SpecRecostScope,
    success: SpecRecostPreview,
    error: NotFound,
  }),
  /**
   * Recosts the chosen specs with their saved inputs. One that changed since the preview so it can
   * no longer be recosted is left alone.
   */
  Rpc.make("applySpecRecost", {
    payload: {
      ...SpecRecostScope,
      specNos: Schema.Array(ItemNo).check(Schema.isMaxLength(5000)),
      reason: Reason,
    },
    success: SpecRecost,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
  Rpc.make("listSpecRecosts", {
    payload: {},
    success: Schema.Array(SpecRecostSummary),
  }),
  Rpc.make("getSpecRecost", {
    payload: { id: RowId },
    success: SpecRecost,
    error: NotFound,
  }),

  Rpc.make("previewSupplierPriceChange", {
    payload: SupplierPriceChangeFields,
    success: SupplierPriceChangePreview,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
  /**
   * With `seen` (the preview's lines) it is refused (`InvalidState`) once any of those prices has
   * moved, so a rise can't go on twice after a lost answer or a colleague's change.
   */
  Rpc.make("applySupplierPriceChange", {
    payload: {
      ...SupplierPriceChangeFields,
      reason: Reason,
      seen: Schema.optionalKey(Schema.Array(SupplierPriceChangeSeen)),
      /**
       * Default today. Ahead, the change waits, and is worked out from the prices as they are on
       * that day.
       */
      effectiveDate: Schema.optionalKey(IsoDate),
    },
    success: SupplierPriceChange,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /** Only one still waiting for its day. */
  Rpc.make("cancelSupplierPriceChange", {
    payload: { id: RowId },
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** Applied and waiting, newest first. */
  Rpc.make("listSupplierPriceChanges", {
    payload: { supplierCode: Schema.optionalKey(AccountCode) },
    success: Schema.Array(SupplierPriceChange),
  }),
  /** Newest first: one material, a supplier or a change. */
  Rpc.make("listSupplierPriceHistory", {
    payload: {
      supplierMaterialId: Schema.optionalKey(RowId),
      supplierCode: Schema.optionalKey(AccountCode),
      changeId: Schema.optionalKey(RowId),
    },
    success: Schema.Array(SupplierPriceHistoryEntry),
  }),
).middleware(Authentication) {}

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

/** As the deletion log keeps it. */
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

const SpecNos = Schema.Array(Schema.String.check(Schema.isMaxLength(20))).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(500),
);

export class SpecDeletionRpcs extends RpcGroup.make(
  /**
   * OrderlineBOX PCKs004. A spec is refused while anything uses it: an order, job, purchase, stock
   * or price list on any version (they all hang on its part), a quote converted to it, a kit that
   * has it as a component, or a price increase that changed its prices.
   */
  Rpc.make("previewSpecDeletion", {
    payload: { specNos: SpecNos },
    success: Schema.Array(SpecDeletionCheck),
  }),
  /**
   * For good, those that still pass the check, with every version and all that hangs on it; each is
   * kept in the deletion log with its rows. Returns the item numbers deleted.
   */
  Rpc.make("deleteSpecs", {
    payload: { specNos: SpecNos, reason: Reason },
    success: Schema.Array(Schema.String),
  }),
  Rpc.make("listSpecDeletions", {
    payload: {},
    success: Schema.Array(SpecDeletion),
  }),
).middleware(Authentication) {}
