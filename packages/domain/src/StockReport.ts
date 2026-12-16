import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { AccountCode, Code, IsoDate, RowId } from "./Common.ts";
import { ItemNo } from "./ItemNumber.ts";
import { materialKinds, materialStockShows, materialValuationIncludes } from "./literals.ts";
import { PartRangeFields, StockCategory, StyleField } from "./Stock.ts";

/**
 * The stock reports people use (go-live questionnaire R1): material stock list, material and
 * finished parts stock valuations, minimum stock list, customer stock status and customer
 * stock retention. Read-only queries over parts, pallets, the movement ledger, open jobs and
 * open orders.
 */

/** Material parts: board sheets, chipboard rolls and other bought-in items. */
export const MaterialKind = Schema.Literals(materialKinds);
export type MaterialKind = typeof MaterialKind.Type;

/**
 * How stock is valued. Every pallet carries the unit cost it was received, booked or
 * adjusted at; valuations multiply each pallet's quantity by that cost (the go-live
 * questionnaire left the month-end method open, A17, so the reports use the cost already
 * held and say so).
 */
export const STOCK_VALUATION_BASIS =
  "Valued at each pallet's own unit cost: what it was received, booked or adjusted at.";

// Material stock list (PCKp015) ---------------------------------------------------------

/** Which material parts the list shows. */
export const MaterialStockShow = Schema.Literals(materialStockShows);
export type MaterialStockShow = typeof MaterialStockShow.Type;

export class MaterialStockLine extends Schema.Class<MaterialStockLine>("MaterialStockLine")({
  partId: RowId,
  partNo: Schema.String,
  kind: MaterialKind,
  /** The part's stock category (stock sheets, rolls, trim, custom sheets or other). */
  category: StockCategory,
  description: Schema.String,
  grade: Schema.NullOr(Schema.String),
  unitCode: Schema.String,
  isStockBoard: Schema.Boolean,
  physical: Schema.Number,
  allocated: Schema.Number,
  free: Schema.Number,
  onOrder: Schema.Number,
  /** Sheets open jobs still need: sheets for the job quantity less sheets already issued. */
  required: Schema.Number,
  /** `physical + onOrder - required`; negative = short. */
  available: Schema.Number,
  minStock: Schema.Number,
}) {}

// Valuations (PCKp017, PCKp016) ---------------------------------------------------------

/** `stock` = stock sheets only, `bespoke` = custom sheets (board bought for one job) only. */
export const MaterialValuationInclude = Schema.Literals(materialValuationIncludes);
export type MaterialValuationInclude = typeof MaterialValuationInclude.Type;

/** A pallet's quantity and value at the valuation date. */
export class ValuedPallet extends Schema.Class<ValuedPallet>("ValuedPallet")({
  palletId: RowId,
  locationCode: Schema.String,
  reference: Schema.String,
  quantity: Schema.Number,
  unitCost: Schema.Number,
  value: Schema.Number,
}) {}

export class MaterialValuationLine extends Schema.Class<MaterialValuationLine>(
  "MaterialValuationLine",
)({
  partId: RowId,
  partNo: Schema.String,
  kind: MaterialKind,
  description: Schema.String,
  unitCode: Schema.String,
  isStockBoard: Schema.Boolean,
  quantity: Schema.Number,
  /** `value / quantity`. */
  averageCost: Schema.Number,
  value: Schema.Number,
  /** The pallets behind the line; empty unless the detailed report was asked for. */
  pallets: Schema.Array(ValuedPallet),
}) {}

export class MaterialStockValuation extends Schema.Class<MaterialStockValuation>(
  "MaterialStockValuation",
)({
  asAt: IsoDate,
  basis: Schema.String,
  lines: Schema.Array(MaterialValuationLine),
  totalValue: Schema.Number,
}) {}

export class FinishedValuationLine extends Schema.Class<FinishedValuationLine>(
  "FinishedValuationLine",
)({
  partId: RowId,
  partNo: Schema.String,
  description: Schema.String,
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  specNo: Schema.NullOr(ItemNo),
  quantity: Schema.Number,
  averageCost: Schema.Number,
  value: Schema.Number,
  /** Day of the part's last stock movement on or before the valuation date. */
  lastMovementOn: Schema.NullOr(IsoDate),
}) {}

export class FinishedStockValuation extends Schema.Class<FinishedStockValuation>(
  "FinishedStockValuation",
)({
  asAt: IsoDate,
  basis: Schema.String,
  lines: Schema.Array(FinishedValuationLine),
  totalValue: Schema.Number,
}) {}

// Customer stock status (PCKp052) -------------------------------------------------------

export class CustomerStockOrder extends Schema.Class<CustomerStockOrder>("CustomerStockOrder")({
  orderNo: Schema.Int,
  lineNo: Schema.Int,
  customerPo: Schema.String,
  dueOn: IsoDate,
  outstanding: Schema.Number,
}) {}

export class CustomerStockStatusLine extends Schema.Class<CustomerStockStatusLine>(
  "CustomerStockStatusLine",
)({
  partId: RowId,
  partNo: Schema.String,
  description: Schema.String,
  customerCode: Schema.String,
  customerName: Schema.String,
  physical: Schema.Number,
  allocated: Schema.Number,
  free: Schema.Number,
  /** Still to make on open jobs for the part (job quantity less booked to stock). */
  inProduction: Schema.Number,
  /** Outstanding quantity of open order lines. */
  ordered: Schema.Number,
  /** `physical - ordered`; negative = the orders need more than is in stock. */
  balance: Schema.Number,
  nextDueOn: Schema.NullOr(IsoDate),
  orders: Schema.Array(CustomerStockOrder),
}) {}

// Customer stock retention (PCKp043) ----------------------------------------------------

/** A pallet of customer stock and how long it has been held. */
export class RetainedPallet extends Schema.Class<RetainedPallet>("RetainedPallet")({
  palletId: RowId,
  partId: RowId,
  partNo: Schema.String,
  description: Schema.String,
  customerCode: Schema.String,
  customerName: Schema.String,
  locationCode: Schema.String,
  reference: Schema.String,
  worksOrderNo: Schema.NullOr(Schema.Int),
  bookedOn: IsoDate,
  ageDays: Schema.Int,
  quantity: Schema.Number,
  unitCost: Schema.Number,
  value: Schema.Number,
}) {}

/** Stock reports. */
export class StockReportRpcs extends RpcGroup.make(
  Rpc.make("materialStockList", {
    payload: {
      /** `held` (default) = stock, on order or required; `required` = open job needs only. */
      show: Schema.optionalKey(MaterialStockShow),
      kind: Schema.optionalKey(MaterialKind),
      /** Only stock sheets (stock-size board). */
      stockBoardOnly: Schema.optionalKey(Schema.Boolean),
      /** Part number or description contains. */
      search: Schema.optionalKey(Schema.String),
      ...PartRangeFields,
    },
    success: Schema.Array(MaterialStockLine),
  }),
  Rpc.make("materialStockValuation", {
    payload: {
      /** End of this day; defaults to today. */
      asAt: Schema.optionalKey(IsoDate),
      kind: Schema.optionalKey(MaterialKind),
      include: Schema.optionalKey(MaterialValuationInclude),
      /** List each part's pallets. */
      detailed: Schema.optionalKey(Schema.Boolean),
      ...PartRangeFields,
    },
    success: MaterialStockValuation,
  }),
  Rpc.make("finishedStockValuation", {
    payload: {
      asAt: Schema.optionalKey(IsoDate),
      customerCode: Schema.optionalKey(AccountCode),
      locationCode: Schema.optionalKey(Code),
      ...PartRangeFields,
      ...StyleField,
    },
    success: FinishedStockValuation,
  }),
  Rpc.make("customerStockStatus", {
    payload: {
      customerCode: Schema.optionalKey(AccountCode),
      /** Only parts with open orders. */
      orderedOnly: Schema.optionalKey(Schema.Boolean),
    },
    success: Schema.Array(CustomerStockStatusLine),
  }),
  Rpc.make("customerStockRetention", {
    payload: {
      /** Pallets booked on or before this day; defaults to 90 days ago. */
      bookedBefore: Schema.optionalKey(IsoDate),
      customerCode: Schema.optionalKey(AccountCode),
      ...PartRangeFields,
      ...StyleField,
    },
    success: Schema.Array(RetainedPallet),
  }),
).middleware(Authentication) {}
