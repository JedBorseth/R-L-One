import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  AlreadyExists,
  atMost,
  Code,
  InsufficientStock,
  InvalidState,
  IsoDate,
  ListPage,
  NonNegative,
  NotFound,
  Opened,
  PageRequest,
  Paging,
  Positive,
  PositiveInt,
  RowId,
  Sixteenths,
  UnknownReference,
  ValidationFailed,
  within,
} from "./Common.ts";
import {
  minimumStockModes,
  stockAdjustmentTypes,
  stockCategories,
  stockClasses,
  stockMovementTypes,
  stockPartKinds,
} from "./literals.ts";

/**
 * Stock: parts, the pallets that hold every unit of it, and the append-only movement ledger behind
 * the stock audit and "as at" valuation.
 */

/**
 * `finished` = a spec version's part (created by sales orders); `roll` is stocked in pounds (unit
 * LB) and bought by the ton.
 */
export const StockPartKind = Schema.Literals(stockPartKinds);
export type StockPartKind = typeof StockPartKind.Type;

export const StockCategory = Schema.Literals(stockCategories);
export type StockCategory = typeof StockCategory.Type;

export const StockMovementType = Schema.Literals(stockMovementTypes);
export type StockMovementType = typeof StockMovementType.Type;

/** `finished` = finished spec parts; `material` = board, rolls and other bought-in parts. */
export const StockClass = Schema.Literals(stockClasses);
export type StockClass = typeof StockClass.Type;

/**
 * Any job may use shared stock, so adjusting it needs an explicit confirmation
 * (`confirmSharedStock`). Finished parts belong to one customer's spec.
 */
export const isSharedStock = (kind: StockPartKind) => kind !== "finished";

/**
 * As OrderlineBOX's reports take it: both inclusive, case ignored; `partTo` also takes every part
 * number that starts with it.
 */
export const PartRangeFields = {
  partFrom: Schema.optionalKey(Schema.String),
  partTo: Schema.optionalKey(Schema.String),
};

/** Default today; not in the future. */
const MovedOnField = { movedOn: Schema.optionalKey(IsoDate) };

/**
 * Of the quantity, what is held at $0 and should have a cost. Trim, and empty pallets kept from
 * deliveries, are $0 on purpose and are not counted.
 */
export const NoCostField = { noCostQty: Schema.Number };

export const NoCostFilter = { noCostOnly: Schema.optionalKey(Schema.Boolean) };

/** The box style of the part's spec, e.g. "0201". */
export const StyleField = { styleNo: Schema.optionalKey(Schema.String) };

const stockPartFields = {
  id: RowId,
  partNo: Schema.String,
  kind: StockPartKind,
  description: Schema.String,
  specVersionId: Schema.NullOr(RowId),
  customerCode: Schema.NullOr(Schema.String),
  /** The customer's own reference on a finished part. */
  customerRef: Schema.optionalKey(Schema.NullOr(Schema.String)),
  materialId: Schema.NullOr(RowId),
  /** The board grade, or a roll's ("40pt chipboard"). */
  grade: Schema.NullOr(Schema.String),
  deckle16ths: Schema.NullOr(Sixteenths),
  chop16ths: Schema.NullOr(Sixteenths),
  sheetFt2: Schema.NullOr(Schema.Number),
  /** Inches. A roll's weight ÷ basis weight ÷ width = linear feet. */
  rollWidthIn: Schema.NullOr(Schema.Number),
  /** Basis weight, lb per MSF. Weight ÷ basis weight = MSF. */
  lbPerMsf: Schema.NullOr(Schema.Number),
  unitCode: Schema.String,
  isStockBoard: Schema.Boolean,
  /** Reusable offcuts, not full sheets. */
  isTrim: Schema.Boolean,
  /** Never `overrun`, which is some of its pallets (`overrun`). */
  category: StockCategory,
  /**
   * Used by RL's own warehouse team (boxes they pack with): taken out with `recordWarehouseUse`.
   */
  warehouseUse: Schema.Boolean,
  /** `null` for staff without `costs.view`. */
  sheetCost: Schema.NullOr(Schema.Number),
  minStock: Schema.Number,
  reorderLevel: Schema.Number,
  /** Finished parts only; null = no maximum. */
  maxStock: Schema.NullOr(Schema.Number),
  active: Schema.Boolean,
  createdAt: Schema.Date,
  /** On every open pallet. */
  physical: Schema.Number,
  /** On pallets allocated to a works order. */
  allocated: Schema.Number,
  free: Schema.Number,
  /** Outstanding quantity of open and part-received PO lines. */
  onOrder: Schema.Number,
  /** Of `onOrder`, what is not for a job: what counts towards the minimum. */
  onOrderForStock: Schema.Number,
  /** Of `physical`, on overrun pallets (a completed job's leftovers sent to stock). */
  overrun: Schema.Number,
  /** Of `allocated`, on overrun pallets. */
  overrunAllocated: Schema.Number,
};

export class StockPart extends Schema.Class<StockPart>("StockPart")(stockPartFields) {}

/** The unit stock is held, moved and costed in. Quantity 0 = closed. */
export class StockPallet extends Schema.Class<StockPallet>("StockPallet")({
  id: RowId,
  partId: RowId,
  partNo: Schema.String,
  /** A finished part's spec description when it has none of its own. */
  partDescription: Schema.String,
  partKind: StockPartKind,
  /** Whose part it is; null for shared stock. */
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  locationCode: Schema.String,
  /** Set when it was put in a warehouse other than the default (a transfer). */
  warehouseCode: Schema.NullOr(Schema.String),
  palletTypeCode: Schema.NullOr(Schema.String),
  reference: Schema.String,
  quantity: Schema.Number,
  /** `null` for staff without `costs.view`. */
  unitCost: Schema.NullOr(Schema.Number),
  /** The job it is allocated to; `null` = free stock. */
  worksOrderNo: Schema.NullOr(Schema.Int),
  /** A completed job's leftover finished goods released to stock. */
  overrun: Schema.Boolean,
  sourceGrnLineId: Schema.NullOr(RowId),
  /** Board and trim lots: the PO on the supplier's load tag; null = PO unknown. */
  poRef: Schema.NullOr(Schema.String),
  /**
   * What came instead of the board ordered: the sheets can't be issued until somebody accepts them
   * (`acceptReceivedBoard`). Null for all other stock.
   */
  notAsOrdered: Schema.NullOr(Schema.String),
  /**
   * The job its load tags print from: the one it is held for, else the one that booked it. Null for
   * board and bought-in stock.
   */
  jobNo: Schema.NullOr(Schema.Int),
  createdAt: Schema.Date,
  closedAt: Schema.NullOr(Schema.Date),
}) {}

/** The most pallets one run of load tags prints. */
export const MAX_LOAD_TAGS = 200;

/**
 * The order is its job's, or the one its goods were bought for; the customer that order's, else the
 * one the item is made for. No costs and no address.
 */
export const LoadTag = Schema.Struct({
  palletId: RowId,
  quantity: Schema.Number,
  createdAt: Schema.Date,
  partNo: Schema.String,
  description: Schema.String,
  /** Null for goods we don't make, and stock counted or adjusted in. */
  woNo: Schema.NullOr(Schema.Int),
  orderNo: Schema.NullOr(Schema.Int),
  lineNo: Schema.NullOr(Schema.Int),
  /** Null for stock nobody in particular is to have. */
  customerName: Schema.NullOr(Schema.String),
  customerPo: Schema.String,
  /** The customer's own name for the item. */
  customerRef: Schema.String,
  /** The name of the delivery address the order goes to; "" for the account's own. */
  deliverTo: Schema.String,
  /** The box's inside size, in 16ths of an inch; 0 when it has none. */
  length16ths: Schema.Int,
  width16ths: Schema.Int,
  depth16ths: Schema.Int,
  bundled: Schema.Boolean,
  bundleQty: Schema.Int,
  /**
   * "2 of 5" among the pallets of the job that booked it, those split off included, as the job's
   * labels number them. Null for a pallet no job booked.
   */
  jobPallet: Schema.optionalKey(Schema.NullOr(Schema.Struct({ no: Schema.Int, of: Schema.Int }))),
});
export type LoadTag = typeof LoadTag.Type;

export class StockPartDetail extends Schema.Class<StockPartDetail>("StockPartDetail")({
  ...stockPartFields,
  pallets: Schema.Array(StockPallet),
}) {}

export class StockMovement extends Schema.Class<StockMovement>("StockMovement")({
  id: RowId,
  partId: RowId,
  partNo: Schema.String,
  palletId: RowId,
  /** "" for history kept before locations were. */
  locationCode: Schema.optionalKey(Schema.String),
  type: StockMovementType,
  quantityDelta: Schema.Number,
  /** `null` for staff without `costs.view`. */
  unitCost: Schema.NullOr(Schema.Number),
  reference: Schema.String,
  reasonCode: Schema.NullOr(Schema.String),
  reasonText: Schema.String,
  /** The part's physical stock after the movement. */
  stockAfter: Schema.Number,
  /**
   * The day it happened, from its document, not the day it was keyed: what a valuation as at a day
   * goes by.
   */
  movedOn: IsoDate,
  occurredAt: Schema.Date,
  /** `null` for imported history and system work. */
  createdByName: Schema.NullOr(Schema.String),
}) {}

export class StockValuationLine extends Schema.Class<StockValuationLine>("StockValuationLine")({
  partId: RowId,
  partNo: Schema.String,
  kind: StockPartKind,
  description: Schema.String,
  quantity: Schema.Number,
  /** `value / quantity`. */
  averageCost: Schema.Number,
  value: Schema.Number,
  /** The item's own account, else its style's; "" when none is set. */
  assetAccount: Schema.String,
  ...NoCostField,
}) {}

/**
 * A BOL dated next week has taken its pallets off the stock list, yet they are in the value until
 * that day: why the two differ.
 */
export const DatedLaterField = {
  /**
   * The value that documents dated after `asAt` already add (or, below 0, take off). 0 for a day
   * gone by.
   */
  datedLater: Schema.Number,
} as const;

/**
 * Rebuilt from the movement ledger at the end of `asAt`, with the three inventory figures a bank
 * asks for: raw material, work in progress and finished goods.
 */
export class StockValuation extends Schema.Class<StockValuation>("StockValuation")({
  asAt: IsoDate,
  lines: Schema.Array(StockValuationLine),
  /** `rawValue + finishedValue`: everything on pallets, without work in progress. */
  totalValue: Schema.Number,
  /** Board, rolls and other supplies. */
  rawValue: Schema.Number,
  finishedValue: Schema.Number,
  /**
   * Material issued to jobs open at the end of `asAt`, at cost, less the share of each made by
   * then. No labour, outwork or overhead. Null when the valuation is of one kind of stock or one
   * part.
   */
  workInProgress: Schema.NullOr(Schema.Struct({ value: Schema.Number, jobs: Schema.Int })),
  /** By account; "" is stock with none. */
  accounts: Schema.Array(
    Schema.Struct({ assetAccount: Schema.String, parts: Schema.Int, value: Schema.Number }),
  ),
  /** Of the lines, those holding stock at no cost (`noCostQty`). */
  noCostLines: Schema.Int,
  /**
   * The same stock by the dates on its documents, as the valuation reports have it: `totalValue`
   * when a day was asked for. Without one, goods on a BOL dated ahead have left the lines and are
   * still in here.
   */
  dayEnd: Schema.Struct({ value: Schema.Number, noCostLines: Schema.Int }),
  ...DatedLaterField,
}) {}

/** Those with no receipt, job, BOL or return behind them. */
export const StockAdjustmentType = Schema.Literals(stockAdjustmentTypes);

/**
 * What the period-end journal posts for one asset account and cause. Home currency, at each
 * pallet's own cost.
 */
export const StockAdjustmentTotal = Schema.Struct({
  /** As `StockValuationLine.assetAccount`. */
  assetAccount: Schema.String,
  type: StockAdjustmentType,
  movements: Schema.Int,
  /** Zero or more. */
  increase: Schema.Number,
  /** Zero or less. */
  decrease: Schema.Number,
  /** `increase + decrease`. */
  net: Schema.Number,
  /** Of the movements, those of stock at no cost: they move no money. */
  noCostMovements: Schema.Int,
});
export type StockAdjustmentTotal = typeof StockAdjustmentTotal.Type;

/**
 * What the minimum is compared with (`PCKp042`): `all` lists every part with one; `available` =
 * free plus on order for stock, board less what open jobs still need; `availableLessOrders` = that
 * less the open requirements no stock is held or on order for.
 */
export const MinimumStockMode = Schema.Literals(minimumStockModes);
export type MinimumStockMode = typeof MinimumStockMode.Type;

/** `PCKp042`. */
export class MinimumStockLine extends Schema.Class<MinimumStockLine>("MinimumStockLine")({
  partId: RowId,
  partNo: Schema.String,
  kind: StockPartKind,
  /** Never `overrun`. */
  category: StockCategory,
  description: Schema.String,
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  unitCode: Schema.String,
  minStock: Schema.Number,
  reorderLevel: Schema.Number,
  physical: Schema.Number,
  free: Schema.Number,
  /** For stock, not for a job. */
  onOrder: Schema.Number,
  /** Outstanding order lines (finished parts) or open jobs' sheets (board). */
  required: Schema.Number,
  /** `minStock` less the figure the mode compares; may be <= 0. */
  shortfall: Schema.Number,
  /** That figure is below the minimum, or at or below the re-order level when the part has one. */
  toReorder: Schema.Boolean,
}) {}

export class LocationStockLine extends Schema.Class<LocationStockLine>("LocationStockLine")({
  partId: RowId,
  partNo: Schema.String,
  kind: StockPartKind,
  description: Schema.String,
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  unitCode: Schema.String,
  locationCode: Schema.String,
  pallets: Schema.Int,
  physical: Schema.Number,
  /** To a job. */
  allocated: Schema.Number,
  free: Schema.Number,
}) {}

/** Customer Location Stock, `PCKp048`. `locationCustomerCode` null = one of RL's own locations. */
export class CustomerLocationStockLine extends Schema.Class<CustomerLocationStockLine>(
  "CustomerLocationStockLine",
)({
  customerCode: Schema.String,
  customerName: Schema.String,
  /** Sales area. */
  areaCode: Schema.NullOr(Schema.String),
  partId: RowId,
  partNo: Schema.String,
  description: Schema.String,
  /** The customer's own reference for the spec. */
  customerRef: Schema.String,
  unitCode: Schema.String,
  locationCode: Schema.String,
  locationDescription: Schema.String,
  locationCustomerCode: Schema.NullOr(Schema.String),
  pallets: Schema.Int,
  physical: Schema.Number,
  allocated: Schema.Number,
  free: Schema.Number,
}) {}

/** Located Stock, `PCKp078`. Pallets with no warehouse are in the default one. */
export class LocatedStockLine extends Schema.Class<LocatedStockLine>("LocatedStockLine")({
  warehouseCode: Schema.NullOr(Schema.String),
  locationCode: Schema.String,
  locationDescription: Schema.String,
  locationCustomerCode: Schema.NullOr(Schema.String),
  partId: RowId,
  partNo: Schema.String,
  kind: StockPartKind,
  description: Schema.String,
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  unitCode: Schema.String,
  pallets: Schema.Int,
  physical: Schema.Number,
  allocated: Schema.Number,
  free: Schema.Number,
  /** When the oldest open pallet here was made. */
  oldestPalletAt: Schema.Date,
}) {}

export const CustomerLocationTransferLine = Schema.Struct({
  partId: RowId,
  fromLocationCode: Code,
  toLocationCode: Code,
  quantity: Positive.check(atMost("quantity")),
});
export type CustomerLocationTransferLine = typeof CustomerLocationTransferLine.Type;

/** 0 empties it. */
export const PalletQuantityChange = Schema.Struct({
  palletId: RowId,
  quantity: NonNegative.check(atMost("quantity")),
  /** What it held when this was typed: refused if that has changed since. */
  was: Schema.optionalKey(NonNegative),
});
export type PalletQuantityChange = typeof PalletQuantityChange.Type;

/** New pallets to add: `pallets` of `quantity` each. */
export const NewPalletsInput = Schema.Struct({
  pallets: PositiveInt.check(Schema.isLessThanOrEqualTo(100)),
  quantity: Positive.check(atMost("quantity")),
  /** Defaults to a finished part's item cost, else the part's sheet cost. */
  unitCost: Schema.optionalKey(NonNegative.check(atMost("price"))),
  locationCode: Schema.optionalKey(Code),
  palletTypeCode: Schema.optionalKey(Code),
  /** Defaults to "Adjustment". */
  reference: Schema.optionalKey(Schema.String),
  /** Allocates them to this open job. */
  worksOrderNo: Schema.optionalKey(Schema.Int),
});
export type NewPalletsInput = typeof NewPalletsInput.Type;

/** The most pallets one move takes, a screenful of ticks and more. */
export const MAX_PALLET_MOVES = 200;

/** From where the person moving it last saw it. */
export const PalletMove = Schema.Struct({
  palletId: RowId,
  /** Refused (`PalletsMoved`) when it is no longer there. Omit to move it from wherever it is. */
  from: Schema.optionalKey(Schema.String),
  to: Code,
});
export type PalletMove = typeof PalletMove.Type;

/** A pallet not where the person moving it saw it. */
export const MovedPallet = Schema.Struct({
  palletId: RowId,
  /** Where it was seen. */
  from: Schema.String,
  locationCode: Schema.String,
  /** Null when nobody is recorded. */
  movedBy: Schema.NullOr(Schema.String),
  movedAt: Schema.NullOr(Schema.Date),
});
export type MovedPallet = typeof MovedPallet.Type;

/** Nothing is moved: they are shown where each is now, and moving from there goes ahead. */
export class PalletsMoved extends Schema.TaggedError<PalletsMoved>()("PalletsMoved", {
  pallets: Schema.Array(MovedPallet),
}) {}

export class StockTransferResult extends Schema.Class<StockTransferResult>("StockTransferResult")({
  from: StockPallet,
  to: StockPallet,
}) {}

const partFilters = {
  kind: Schema.optionalKey(StockPartKind),
  search: Schema.optionalKey(Schema.String),
  customerCode: Schema.optionalKey(Schema.String),
  /** With `customerCode`: the house account's too, which anyone buys. */
  withStockItems: Schema.optionalKey(Schema.Boolean),
  materialId: Schema.optionalKey(RowId),
  includeInactive: Schema.optionalKey(Schema.Boolean),
  /** Only parts with physical stock. */
  inStockOnly: Schema.optionalKey(Schema.Boolean),
  /** Leaves out board bought for one job. */
  stockBoardOnly: Schema.optionalKey(Schema.Boolean),
  warehouseUseOnly: Schema.optionalKey(Schema.Boolean),
};

const locationStockFilters = {
  stockClass: Schema.optionalKey(StockClass),
  locationCode: Schema.optionalKey(Code),
  partId: Schema.optionalKey(RowId),
  customerCode: Schema.optionalKey(Schema.String),
  search: Schema.optionalKey(Schema.String),
};

const customerLocationStockFilters = {
  customerCode: Schema.optionalKey(Schema.String),
  areaFrom: Schema.optionalKey(Schema.String),
  areaTo: Schema.optionalKey(Schema.String),
  locationFrom: Schema.optionalKey(Schema.String),
  locationTo: Schema.optionalKey(Schema.String),
  customerLocationsOnly: Schema.optionalKey(Schema.Boolean),
};

const locatedStockFilters = {
  stockClass: Schema.optionalKey(StockClass),
  warehouseCode: Schema.optionalKey(Code),
  locationCode: Schema.optionalKey(Code),
  customerCode: Schema.optionalKey(Schema.String),
  search: Schema.optionalKey(Schema.String),
};

export const OpenPalletCounts = Schema.Struct({ open: Schema.Int, allocated: Schema.Int });

/** What `listPallets` and `pagePallets` filter by. */
const listPalletsFilters = {
  /** By the number on its load tag. */
  palletId: Schema.optionalKey(RowId),
  partId: Schema.optionalKey(RowId),
  worksOrderNo: Schema.optionalKey(Schema.Int),
  /** Whatever capitals and spaces it is typed with. */
  locationCode: Schema.optionalKey(Schema.String),
  customerCode: Schema.optionalKey(Schema.String),
  /** Only finished stock, or only material stock. */
  stockClass: Schema.optionalKey(StockClass),
  freeOnly: Schema.optionalKey(Schema.Boolean),
  /** Only board held for an open or in-progress job that has had no board issued. */
  boardToIssue: Schema.optionalKey(Schema.Boolean),
  includeClosed: Schema.optionalKey(Schema.Boolean),
};

/** What `listStockMovements` and `pageStockMovements` filter by. */
const listStockMovementsFilters = {
  partId: Schema.optionalKey(RowId),
  palletId: Schema.optionalKey(RowId),
  type: Schema.optionalKey(StockMovementType),
  /** By `movedOn`. */
  from: Schema.optionalKey(IsoDate),
  to: Schema.optionalKey(IsoDate),
};

const AdjustErrors = Schema.Union([
  NotFound,
  UnknownReference,
  ValidationFailed,
  InsufficientStock,
  InvalidState,
]);

export class StockRpcs extends RpcGroup.make(
  Rpc.make("listParts", {
    payload: { ...partFilters, ...Paging },
    success: Schema.Array(StockPart),
  }),
  Rpc.make("pageParts", {
    payload: { ...partFilters, ...PageRequest },
    success: ListPage(StockPart),
  }),
  Rpc.make("getPart", {
    payload: { id: RowId },
    success: StockPartDetail,
    error: NotFound,
  }),
  Rpc.make("createPart", {
    payload: {
      /** `finished` parts come from sales orders and are refused here. */
      kind: StockPartKind,
      /** Board: derived from grade and size when omitted. */
      partNo: Schema.optionalKey(Schema.String),
      description: Schema.optionalKey(Schema.String),
      materialId: Schema.optionalKey(RowId),
      deckle16ths: Schema.optionalKey(Sixteenths.check(atMost("sixteenths"))),
      chop16ths: Schema.optionalKey(Sixteenths.check(atMost("sixteenths"))),
      /** Rolls: e.g. "40pt chipboard". */
      grade: Schema.optionalKey(Schema.String),
      /** Rolls (required): inches. */
      rollWidthIn: Schema.optionalKey(Positive.check(atMost("inches"))),
      /** Rolls (required): lb per MSF. */
      lbPerMsf: Schema.optionalKey(Positive.check(atMost("weight"))),
      /** Defaults to EAC, LB for a roll. */
      unitCode: Schema.optionalKey(Code),
      isStockBoard: Schema.optionalKey(Schema.Boolean),
      isTrim: Schema.optionalKey(Schema.Boolean),
      /** Per sheet for board, per lb for a roll. */
      sheetCost: Schema.optionalKey(NonNegative.check(atMost("price"))),
      minStock: Schema.optionalKey(NonNegative.check(atMost("quantity"))),
      reorderLevel: Schema.optionalKey(NonNegative.check(atMost("quantity"))),
    },
    success: StockPart,
    error: Schema.Union([NotFound, UnknownReference, ValidationFailed, AlreadyExists]),
  }),
  Rpc.make("updatePart", {
    payload: {
      id: RowId,
      description: Schema.optionalKey(Schema.String),
      unitCode: Schema.optionalKey(Code),
      isStockBoard: Schema.optionalKey(Schema.Boolean),
      sheetCost: Schema.optionalKey(NonNegative.check(atMost("price"))),
      minStock: Schema.optionalKey(NonNegative.check(atMost("quantity"))),
      reorderLevel: Schema.optionalKey(NonNegative.check(atMost("quantity"))),
      /** Finished parts: not under the minimum or re-order level; null = none. */
      maxStock: Schema.optionalKey(Schema.NullOr(Positive.check(atMost("quantity")))),
      active: Schema.optionalKey(Schema.Boolean),
      /** Roll parts only. */
      lbPerMsf: Schema.optionalKey(Positive.check(atMost("weight"))),
      /** `StockPart.warehouseUse`. */
      warehouseUse: Schema.optionalKey(Schema.Boolean),
      ...Opened,
    },
    success: StockPart,
    error: Schema.Union([InvalidState, NotFound, UnknownReference, ValidationFailed]),
  }),
  Rpc.make("listPallets", {
    payload: { ...listPalletsFilters, ...Paging },
    success: Schema.Array(StockPallet),
  }),
  /** How many pallets have stock on them, every one counted. */
  Rpc.make("openPalletCounts", { success: OpenPalletCounts }),
  Rpc.make("pagePallets", {
    payload: { ...listPalletsFilters, ...PageRequest },
    success: ListPage(StockPallet),
  }),
  Rpc.make("adjustStock", {
    payload: {
      partId: RowId,
      /** Negative removes stock, and needs `palletId`. */
      quantityDelta: Schema.Number.check(within("quantity")),
      /** Omit on a positive adjustment to put the stock on a new pallet. */
      palletId: Schema.optionalKey(RowId),
      /**
       * Of a new pallet: defaults to a finished part's item cost (its spec's costing at the
       * quantity), else the part's sheet cost.
       */
      unitCost: Schema.optionalKey(NonNegative.check(atMost("price"))),
      reasonCode: Schema.optionalKey(Code),
      reasonText: Schema.String,
      locationCode: Schema.optionalKey(Code),
      palletTypeCode: Schema.optionalKey(Code),
      /** Of a new pallet; defaults to "Adjustment". */
      reference: Schema.optionalKey(Schema.String),
      worksOrderNo: Schema.optionalKey(Schema.Int),
      ...MovedOnField,
      /** Required for shared stock (`isSharedStock`). */
      confirmSharedStock: Schema.optionalKey(Schema.Boolean),
    },
    success: StockPallet,
    error: AdjustErrors,
  }),
  /** Adjust Pallet Stock (`PCKt010`): one reason, all or nothing. */
  Rpc.make("adjustPalletStock", {
    payload: {
      partId: RowId,
      /** A pallet given its current quantity is left alone. */
      pallets: Schema.Array(PalletQuantityChange),
      add: Schema.optionalKey(NewPalletsInput),
      reasonCode: Schema.optionalKey(Code),
      reasonText: Schema.String,
      ...MovedOnField,
      confirmSharedStock: Schema.optionalKey(Schema.Boolean),
    },
    success: StockPartDetail,
    error: AdjustErrors,
  }),
  /**
   * Kept apart from count corrections and customer shipments by its own movement type. Takes free
   * pallets oldest first when none is named; never stock allocated to a job.
   */
  Rpc.make("recordWarehouseUse", {
    payload: {
      partId: RowId,
      quantity: Positive.check(atMost("quantity")),
      /** Omit to take free stock, oldest pallet first. */
      palletId: Schema.optionalKey(RowId),
      note: Schema.optionalKey(Schema.String),
      ...MovedOnField,
    },
    success: StockPartDetail,
    error: Schema.Union([NotFound, ValidationFailed, InsufficientStock, InvalidState]),
  }),
  Rpc.make("transferStock", {
    payload: {
      palletId: RowId,
      quantity: Positive.check(atMost("quantity")),
      toPartId: RowId,
      reference: Schema.optionalKey(Schema.String),
      /** Defaults to the source pallet's. */
      locationCode: Schema.optionalKey(Code),
      warehouseCode: Schema.optionalKey(Code),
    },
    success: StockTransferResult,
    error: Schema.Union([
      NotFound,
      InvalidState,
      ValidationFailed,
      InsufficientStock,
      UnknownReference,
    ]),
  }),
  /**
   * The new pallet keeps the part, job hold, location, warehouse and cost; both need a new load
   * tag. Board is not split: it is kept by the sheet.
   */
  Rpc.make("splitPallet", {
    payload: { palletId: RowId, quantity: Positive.check(atMost("quantity")) },
    success: StockTransferResult,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed, InsufficientStock]),
  }),
  /**
   * The whole pallet; moving it to where it already is changes nothing. Board has no location: it
   * is kept by the sheet.
   */
  Rpc.make("movePallet", {
    payload: {
      palletId: RowId,
      locationCode: Code,
      /** `PalletMove.from`. */
      from: Schema.optionalKey(Schema.String),
    },
    success: StockPallet,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed, UnknownReference, PalletsMoved]),
  }),
  /** All or none; also how a move is undone. */
  Rpc.make("movePallets", {
    payload: {
      moves: Schema.Array(PalletMove).check(
        Schema.isMinLength(1),
        Schema.isMaxLength(MAX_PALLET_MOVES),
      ),
    },
    success: Schema.Array(StockPallet),
    error: Schema.Union([NotFound, InvalidState, ValidationFailed, UnknownReference, PalletsMoved]),
  }),
  /** In the order asked; one that is gone is left out. */
  Rpc.make("listLoadTags", {
    payload: {
      palletIds: Schema.Array(RowId).check(
        Schema.isMinLength(1),
        Schema.isMaxLength(MAX_LOAD_TAGS),
      ),
    },
    success: Schema.Array(LoadTag),
  }),
  Rpc.make("allocatePallet", {
    payload: {
      palletId: RowId,
      /** `null` frees it. */
      worksOrderNo: Schema.NullOr(Schema.Int),
    },
    success: StockPallet,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("listStockMovements", {
    payload: { ...listStockMovementsFilters, ...Paging },
    success: Schema.Array(StockMovement),
  }),
  Rpc.make("pageStockMovements", {
    payload: {
      ...listStockMovementsFilters,
      /** By `movedOn`, latest first unless `oldestFirst`. */
      oldestFirst: Schema.optionalKey(Schema.Boolean),
      ...PageRequest,
    },
    success: ListPage(StockMovement),
  }),
  Rpc.make("stockValuation", {
    payload: {
      /**
       * Left out, it is the stock on hand now (`PartStock`), shipments already made under a later
       * date taken off.
       */
      asAt: Schema.optionalKey(IsoDate),
      kind: Schema.optionalKey(StockPartKind),
      partId: Schema.optionalKey(RowId),
      ...NoCostFilter,
    },
    success: StockValuation,
  }),
  /**
   * For the period-end journal: adjustments, stocktake variances, warehouse use and trim. Both days
   * inclusive. Needs `costs.view`.
   */
  Rpc.make("stockAdjustmentTotals", {
    payload: { from: IsoDate, to: IsoDate },
    success: Schema.Array(StockAdjustmentTotal),
  }),
  Rpc.make("minimumStockList", {
    payload: {
      kind: Schema.optionalKey(StockPartKind),
      mode: Schema.optionalKey(MinimumStockMode),
      customerCode: Schema.optionalKey(Schema.String),
      ...PartRangeFields,
      ...StyleField,
    },
    success: Schema.Array(MinimumStockLine),
  }),
  /**
   * `PCKp046`, the "By part" view of Stock by location (docs/departures.md, "One stock by location
   * screen").
   */
  Rpc.make("locationStock", {
    payload: { ...locationStockFilters, ...Paging },
    success: Schema.Array(LocationStockLine),
  }),
  Rpc.make("pageLocationStock", {
    payload: { ...locationStockFilters, ...PageRequest },
    success: ListPage(LocationStockLine),
  }),
  /** `PCKp048`. Ranges are inclusive, case ignored. */
  Rpc.make("customerLocationStock", {
    payload: { ...customerLocationStockFilters, ...Paging },
    success: Schema.Array(CustomerLocationStockLine),
  }),
  Rpc.make("pageCustomerLocationStock", {
    payload: { ...customerLocationStockFilters, ...PageRequest },
    success: ListPage(CustomerLocationStockLine),
  }),
  /** `PCKp078`, the "By warehouse bin" view of Stock by location. */
  Rpc.make("locatedStock", {
    payload: { ...locatedStockFilters, ...Paging },
    success: Schema.Array(LocatedStockLine),
  }),
  Rpc.make("pageLocatedStock", {
    payload: { ...locatedStockFilters, ...PageRequest },
    success: ListPage(LocatedStockLine),
  }),
  /**
   * `PCKt019`: all lines or none. Free pallets move first, oldest first; a pallet allocated to a
   * job keeps its job. Returns the stock at the locations afterwards.
   */
  Rpc.make("transferCustomerLocationStock", {
    payload: {
      customerCode: Schema.String,
      lines: Schema.Array(CustomerLocationTransferLine).check(
        Schema.isMinLength(1),
        Schema.isMaxLength(200),
      ),
    },
    success: Schema.Array(CustomerLocationStockLine),
    error: Schema.Union([NotFound, UnknownReference, ValidationFailed, InsufficientStock]),
  }),
).middleware(Authentication) {}
