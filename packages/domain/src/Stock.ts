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
 * Stock: parts (finished spec parts, board sheets, other stocked items), the pallets that
 * hold every unit of stock, and the append-only movement ledger behind the stock audit and
 * "as at" valuation.
 */

/**
 * `finished` = a spec version's part (created by sales orders); `board` = a sheet size;
 * `roll` = a roll of chipboard, stocked in pounds (unit LB) and bought by the ton.
 */
export const StockPartKind = Schema.Literals(stockPartKinds);
export type StockPartKind = typeof StockPartKind.Type;

/** The Stock tabs (`stockCategories`). */
export const StockCategory = Schema.Literals(stockCategories);
export type StockCategory = typeof StockCategory.Type;

export const StockMovementType = Schema.Literals(stockMovementTypes);
export type StockMovementType = typeof StockMovementType.Type;

/** `finished` = finished spec parts; `material` = board, rolls and other bought-in parts. */
export const StockClass = Schema.Literals(stockClasses);
export type StockClass = typeof StockClass.Type;

/**
 * Board, rolls and other bought-in parts are shared stock: any job may use them, so adjusting
 * them needs an explicit confirmation (`confirmSharedStock`). Finished parts belong to one
 * customer's spec.
 */
export const isSharedStock = (kind: StockPartKind) => kind !== "finished";

/**
 * A part number range, as OrderlineBOX's reports take it: from this part number, to this one
 * (both inclusive, case ignored; `partTo` also takes every part number that starts with it).
 */
export const PartRangeFields = {
  partFrom: Schema.optionalKey(Schema.String),
  partTo: Schema.optionalKey(Schema.String),
};

/** The day stock was used, lost or found, when it is keyed later. Default today; not in the future. */
const MovedOnField = { movedOn: Schema.optionalKey(IsoDate) };

/**
 * Of a valuation line's quantity, what is held at $0 and should have a cost: the value is short by
 * it. Trim, and empty pallets kept from deliveries, are $0 on purpose and are not counted.
 */
export const NoCostField = { noCostQty: Schema.Number };

/** Only lines holding stock at no cost (`noCostQty`). */
export const NoCostFilter = { noCostOnly: Schema.optionalKey(Schema.Boolean) };

/** Only finished parts whose spec is in this box style (style number, e.g. "0201"). */
export const StyleField = { styleNo: Schema.optionalKey(Schema.String) };

const stockPartFields = {
  id: RowId,
  partNo: Schema.String,
  kind: StockPartKind,
  description: Schema.String,
  specVersionId: Schema.NullOr(RowId),
  customerCode: Schema.NullOr(Schema.String),
  /** What its customer calls a finished part: their own reference on the item. */
  customerRef: Schema.optionalKey(Schema.NullOr(Schema.String)),
  materialId: Schema.NullOr(RowId),
  /** The board grade of a board part, or the grade of a roll ("40pt chipboard"). */
  grade: Schema.NullOr(Schema.String),
  deckle16ths: Schema.NullOr(Sixteenths),
  chop16ths: Schema.NullOr(Sixteenths),
  /** Area of one sheet in ft² (board parts). */
  sheetFt2: Schema.NullOr(Schema.Number),
  /** Roll parts: the roll's width, inches. Weight ÷ basis weight ÷ width = linear feet. */
  rollWidthIn: Schema.NullOr(Schema.Number),
  /** Roll parts: basis weight, lb per MSF. Weight ÷ basis weight = MSF. */
  lbPerMsf: Schema.NullOr(Schema.Number),
  unitCode: Schema.String,
  isStockBoard: Schema.Boolean,
  /** A board part that holds reusable offcuts (trim), not full sheets. */
  isTrim: Schema.Boolean,
  /** The part's stock category; never `overrun`, which is some of its pallets (`overrun`). */
  category: StockCategory,
  /**
   * Used in our warehouse: stock RL's own warehouse team uses (e.g. stock boxes they pack
   * with). Such parts list together and take stock out with `recordWarehouseUse`.
   */
  warehouseUse: Schema.Boolean,
  /** Cost of one unit; `null` for staff without `costs.view`. */
  sheetCost: Schema.NullOr(Schema.Number),
  minStock: Schema.Number,
  reorderLevel: Schema.Number,
  /** The most to keep (finished parts); null = no maximum. */
  maxStock: Schema.NullOr(Schema.Number),
  active: Schema.Boolean,
  createdAt: Schema.Date,
  /** Stock on every open pallet. */
  physical: Schema.Number,
  /** Stock on pallets allocated to a works order. */
  allocated: Schema.Number,
  /** `physical - allocated`. */
  free: Schema.Number,
  /** Outstanding quantity of open and part-received PO lines. */
  onOrder: Schema.Number,
  /** Of `onOrder`, what is not for a job: what counts towards the minimum. */
  onOrderForStock: Schema.Number,
  /** Of `physical`, the stock on overrun pallets (a completed job's leftovers sent to stock). */
  overrun: Schema.Number,
  /** Of `allocated`, the stock on overrun pallets. */
  overrunAllocated: Schema.Number,
};

/** A part with its stock figures. */
export class StockPart extends Schema.Class<StockPart>("StockPart")(stockPartFields) {}

/** A pallet: the unit stock is held, moved and costed in. Quantity 0 = closed. */
export class StockPallet extends Schema.Class<StockPallet>("StockPallet")({
  id: RowId,
  partId: RowId,
  partNo: Schema.String,
  /** The part's description (a finished part's spec description when it has none). */
  partDescription: Schema.String,
  partKind: StockPartKind,
  /** Whose part it is; null for shared stock. */
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  locationCode: Schema.String,
  /** Set when the pallet was put in a warehouse other than the default (a transfer). */
  warehouseCode: Schema.NullOr(Schema.String),
  palletTypeCode: Schema.NullOr(Schema.String),
  reference: Schema.String,
  quantity: Schema.Number,
  /** `null` for staff without `costs.view`. */
  unitCost: Schema.NullOr(Schema.Number),
  /** The job the pallet is allocated to; `null` = free stock. */
  worksOrderNo: Schema.NullOr(Schema.Int),
  /** Overrun: a completed job's leftover finished goods released to stock on this pallet. */
  overrun: Schema.Boolean,
  sourceGrnLineId: Schema.NullOr(RowId),
  /** Board and trim lots: the PO on the supplier's load tag; null = PO unknown. */
  poRef: Schema.NullOr(Schema.String),
  /**
   * What came instead of the board ordered, on sheets set aside at goods in: they can't be issued
   * until somebody accepts them (`acceptReceivedBoard`). Null for all other stock.
   */
  notAsOrdered: Schema.NullOr(Schema.String),
  /**
   * The job whose finished goods are on the pallet (the job it is held for, else the job that
   * booked it): its load tags print from that job. Null for board and bought-in stock.
   */
  jobNo: Schema.NullOr(Schema.Int),
  createdAt: Schema.Date,
  closedAt: Schema.NullOr(Schema.Date),
}) {}

/** The most pallets one run of load tags prints. */
export const MAX_LOAD_TAGS = 200;

/**
 * What a pallet's load tag says, whatever the pallet came from: made, bought in, counted or
 * adjusted in. The order is its job's, or the one its goods were bought for; the customer that
 * order's, else the one the item is made for. No costs and no address, only its name.
 */
export const LoadTag = Schema.Struct({
  palletId: RowId,
  quantity: Schema.Number,
  createdAt: Schema.Date,
  partNo: Schema.String,
  description: Schema.String,
  /** The job that made it; null for goods we don't make, and stock counted or adjusted in. */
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
   * Its place among the pallets of the job that booked it, those split off them included, as the
   * job's own labels number them: "2 of 5". Null for a pallet no job booked.
   */
  jobPallet: Schema.optionalKey(Schema.NullOr(Schema.Struct({ no: Schema.Int, of: Schema.Int }))),
});
export type LoadTag = typeof LoadTag.Type;

/** A part with its open pallets. */
export class StockPartDetail extends Schema.Class<StockPartDetail>("StockPartDetail")({
  ...stockPartFields,
  pallets: Schema.Array(StockPallet),
}) {}

/** One row of the stock audit. */
export class StockMovement extends Schema.Class<StockMovement>("StockMovement")({
  id: RowId,
  partId: RowId,
  partNo: Schema.String,
  palletId: RowId,
  /** Where the stock came from or went to; "" for history kept before locations were. */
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
   * The day it happened, from its document (the receipt, BOL, issue, return or count). Stock is
   * valued as at a day by it.
   */
  movedOn: IsoDate,
  /** When it was keyed. */
  occurredAt: Schema.Date,
  /** Who made the movement; `null` for imported history and system work. */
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
  /** The account its stock is held in: the item's own, else its style's; "" when none is set. */
  assetAccount: Schema.String,
  ...NoCostField,
}) {}

/**
 * What a valuation as at today (or a day ahead) says of paperwork dated after it: a BOL dated
 * next week has taken its pallets off the stock list, and they are still in the value until that
 * day. It is why the two differ.
 */
export const DatedLaterField = {
  /**
   * The value that documents dated after `asAt` and entered already add (or, below 0, take off).
   * 0 for a day gone by.
   */
  datedLater: Schema.Number,
} as const;

/**
 * Quantity and value per part at the end of `asAt`, rebuilt from the movement ledger, with the
 * three inventory figures a bank asks for: raw material, work in progress and finished goods.
 */
export class StockValuation extends Schema.Class<StockValuation>("StockValuation")({
  asAt: IsoDate,
  lines: Schema.Array(StockValuationLine),
  /** Everything on pallets: `rawValue + finishedValue`. Work in progress is not in it. */
  totalValue: Schema.Number,
  /** Board, rolls and other supplies. */
  rawValue: Schema.Number,
  finishedValue: Schema.Number,
  /**
   * Material issued to jobs open at the end of `asAt`, at cost, less the share of each job that
   * was made by then. No labour, outwork or overhead. Null when the valuation is of one kind of
   * stock or one part.
   */
  workInProgress: Schema.NullOr(Schema.Struct({ value: Schema.Number, jobs: Schema.Int })),
  /** The stock on pallets by the account it is held in, by account; "" is stock with none. */
  accounts: Schema.Array(
    Schema.Struct({ assetAccount: Schema.String, parts: Schema.Int, value: Schema.Number }),
  ),
  /** Of the lines, those holding stock at no cost (`noCostQty`). */
  noCostLines: Schema.Int,
  /**
   * The same stock at the end of `asAt` by the dates on its documents, as the valuation reports
   * have it. It is `totalValue` when a day was asked for; without one the lines are what is on
   * hand now, which goods on a BOL dated ahead have already left.
   */
  dayEnd: Schema.Struct({ value: Schema.Number, noCostLines: Schema.Int }),
  ...DatedLaterField,
}) {}

/** Movements that change what stock is worth with no receipt, job, BOL or return behind them. */
export const StockAdjustmentType = Schema.Literals(stockAdjustmentTypes);

/**
 * What stock was adjusted by over some dates, for one asset account and one cause: what the
 * period-end journal posts. In home currency, at each pallet's own cost.
 */
export const StockAdjustmentTotal = Schema.Struct({
  /** The account its stock is held in, as `StockValuationLine.assetAccount`; "" when none is set. */
  assetAccount: Schema.String,
  type: StockAdjustmentType,
  movements: Schema.Int,
  /** What went on, zero or more. */
  increase: Schema.Number,
  /** What came off, zero or less. */
  decrease: Schema.Number,
  /** `increase + decrease`: the change in the account. */
  net: Schema.Number,
  /** Of the movements, those of stock at no cost: they move no money. */
  noCostMovements: Schema.Int,
});
export type StockAdjustmentTotal = typeof StockAdjustmentTotal.Type;

/**
 * Which parts the minimum stock list shows (`PCKp042`): `all` = every part with a minimum;
 * `physical` = physical stock below it; `available` = free stock plus on order for stock below
 * it, board always less what open jobs still need, as Board inventory shows it; `availableLessOrders` = that less the open requirements no stock is held or on order for.
 */
export const MinimumStockMode = Schema.Literals(minimumStockModes);
export type MinimumStockMode = typeof MinimumStockMode.Type;

/** A part with a minimum stock level, and how far it is below it. */
export class MinimumStockLine extends Schema.Class<MinimumStockLine>("MinimumStockLine")({
  partId: RowId,
  partNo: Schema.String,
  kind: StockPartKind,
  /** The part's stock category (never `overrun`). */
  category: StockCategory,
  description: Schema.String,
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  unitCode: Schema.String,
  minStock: Schema.Number,
  reorderLevel: Schema.Number,
  physical: Schema.Number,
  free: Schema.Number,
  /** On order for stock, not for a job. */
  onOrder: Schema.Number,
  /** Open requirements: outstanding order lines (finished parts) or open jobs' sheets (board). */
  required: Schema.Number,
  /** `minStock` less the figure the mode compares (free + on order by default); may be <= 0. */
  shortfall: Schema.Number,
  /**
   * Time to re-order: the figure the mode compares is below the minimum, or at or below the
   * re-order level when the part has one.
   */
  toReorder: Schema.Boolean,
}) {}

/** One part's stock at one location (Location Stock, `PCKp046`). */
export class LocationStockLine extends Schema.Class<LocationStockLine>("LocationStockLine")({
  partId: RowId,
  partNo: Schema.String,
  kind: StockPartKind,
  description: Schema.String,
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  unitCode: Schema.String,
  locationCode: Schema.String,
  /** Open pallets of the part at the location. */
  pallets: Schema.Int,
  physical: Schema.Number,
  /** On pallets allocated to a job. */
  allocated: Schema.Number,
  free: Schema.Number,
}) {}

/**
 * A customer's finished stock of one part at one location (Customer Location Stock,
 * `PCKp048`). `locationCustomerCode` is set when the location is a customer location (a site
 * of the customer's own); null = one of RL's own locations.
 */
export class CustomerLocationStockLine extends Schema.Class<CustomerLocationStockLine>(
  "CustomerLocationStockLine",
)({
  customerCode: Schema.String,
  customerName: Schema.String,
  /** The customer's sales area. */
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

/**
 * One part's stock in one warehouse bin (Located Stock, `PCKp078`): warehouse, then location.
 * Pallets with no warehouse are in the default warehouse.
 */
export class LocatedStockLine extends Schema.Class<LocatedStockLine>("LocatedStockLine")({
  warehouseCode: Schema.NullOr(Schema.String),
  locationCode: Schema.String,
  locationDescription: Schema.String,
  /** Set when the location is a customer location. */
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

/** One row of Transfer Customer Location Stock: move this much of a part to another location. */
export const CustomerLocationTransferLine = Schema.Struct({
  partId: RowId,
  fromLocationCode: Code,
  toLocationCode: Code,
  quantity: Positive.check(atMost("quantity")),
});
export type CustomerLocationTransferLine = typeof CustomerLocationTransferLine.Type;

/** A pallet row of Adjust Pallet Stock and its new quantity (0 empties it). */
export const PalletQuantityChange = Schema.Struct({
  palletId: RowId,
  quantity: NonNegative.check(atMost("quantity")),
  /** What the pallet held when the new quantity was typed: refused if that has changed since. */
  was: Schema.optionalKey(NonNegative),
});
export type PalletQuantityChange = typeof PalletQuantityChange.Type;

/** New pallets to add: `pallets` of `quantity` each. */
export const NewPalletsInput = Schema.Struct({
  pallets: PositiveInt.pipe(Schema.check(Schema.isLessThanOrEqualTo(100))),
  quantity: Positive.check(atMost("quantity")),
  /** Cost per unit; defaults to a finished part's item cost, else the part's sheet cost. */
  unitCost: Schema.optionalKey(NonNegative.check(atMost("price"))),
  locationCode: Schema.optionalKey(Code),
  palletTypeCode: Schema.optionalKey(Code),
  /** The pallets' reference; defaults to "Adjustment". */
  reference: Schema.optionalKey(Schema.String),
  /** Allocate the new pallets to this open job. */
  worksOrderNo: Schema.optionalKey(Schema.Int),
});
export type NewPalletsInput = typeof NewPalletsInput.Type;

/** The most pallets one move takes, a screenful of ticks and more. */
export const MAX_PALLET_MOVES = 200;

/** A pallet to move: from where the person moving it last saw it, to where it goes. */
export const PalletMove = Schema.Struct({
  palletId: RowId,
  /** Refused (`PalletsMoved`) when it is no longer there. Omit to move it from wherever it is. */
  from: Schema.optionalKey(Schema.String),
  to: Code,
});
export type PalletMove = typeof PalletMove.Type;

/** A pallet that is not where the person moving it saw it. */
export const MovedPallet = Schema.Struct({
  palletId: RowId,
  /** Where it was seen. */
  from: Schema.String,
  /** Where it is now. */
  locationCode: Schema.String,
  /** Who moved it there last, and when; null when nobody is recorded. */
  movedBy: Schema.NullOr(Schema.String),
  movedAt: Schema.NullOr(Schema.Date),
});
export type MovedPallet = typeof MovedPallet.Type;

/**
 * Somebody else moved these pallets since the person moving them looked. Nothing is moved: they
 * are shown where each is now, and moving it again from there goes ahead.
 */
export class PalletsMoved extends Schema.TaggedError<PalletsMoved>()("PalletsMoved", {
  pallets: Schema.Array(MovedPallet),
}) {}

export class StockTransferResult extends Schema.Class<StockTransferResult>("StockTransferResult")({
  from: StockPallet,
  to: StockPallet,
}) {}

/** Stock and pallets. */
const partFilters = {
  kind: Schema.optionalKey(StockPartKind),
  /** Part number or description contains. */
  search: Schema.optionalKey(Schema.String),
  customerCode: Schema.optionalKey(Schema.String),
  /** With `customerCode`: the stock items too (the house account's), which anyone buys. */
  withStockItems: Schema.optionalKey(Schema.Boolean),
  materialId: Schema.optionalKey(RowId),
  includeInactive: Schema.optionalKey(Schema.Boolean),
  /** Only parts with physical stock. */
  inStockOnly: Schema.optionalKey(Schema.Boolean),
  /** Only stock-board sizes, leaving out board bought for one job. */
  stockBoardOnly: Schema.optionalKey(Schema.Boolean),
  /** Only parts marked as used in our warehouse. */
  warehouseUseOnly: Schema.optionalKey(Schema.Boolean),
};

/** What Location Stock (`PCKp046`) is narrowed by. */
const locationStockFilters = {
  stockClass: Schema.optionalKey(StockClass),
  locationCode: Schema.optionalKey(Code),
  partId: Schema.optionalKey(RowId),
  customerCode: Schema.optionalKey(Schema.String),
  /** Part number or description contains. */
  search: Schema.optionalKey(Schema.String),
};

/** What Customer Location Stock (`PCKp048`) is narrowed by. Ranges are inclusive, case ignored. */
const customerLocationStockFilters = {
  customerCode: Schema.optionalKey(Schema.String),
  areaFrom: Schema.optionalKey(Schema.String),
  areaTo: Schema.optionalKey(Schema.String),
  locationFrom: Schema.optionalKey(Schema.String),
  locationTo: Schema.optionalKey(Schema.String),
  /** Only stock at customer locations. */
  customerLocationsOnly: Schema.optionalKey(Schema.Boolean),
};

/** What Located Stock (`PCKp078`) is narrowed by. */
const locatedStockFilters = {
  stockClass: Schema.optionalKey(StockClass),
  warehouseCode: Schema.optionalKey(Code),
  locationCode: Schema.optionalKey(Code),
  /** The part's customer. */
  customerCode: Schema.optionalKey(Schema.String),
  /** Part number or description contains. */
  search: Schema.optionalKey(Schema.String),
};

/** Pallets with stock on them, and how many of those are allocated to a job. */
export const OpenPalletCounts = Schema.Struct({ open: Schema.Int, allocated: Schema.Int });
export type OpenPalletCounts = typeof OpenPalletCounts.Type;

/** What `listPallets` and `pagePallets` filter by. */
const listPalletsFilters = {
  /** This one pallet, by the number on its load tag. */
  palletId: Schema.optionalKey(RowId),
  partId: Schema.optionalKey(RowId),
  worksOrderNo: Schema.optionalKey(Schema.Int),
  /** The pallets at this location, whatever capitals and spaces it is typed with. */
  locationCode: Schema.optionalKey(Schema.String),
  /** Only pallets of this customer's parts. */
  customerCode: Schema.optionalKey(Schema.String),
  /** Only finished stock, or only material stock. */
  stockClass: Schema.optionalKey(StockClass),
  /** Only pallets not allocated to a job. */
  freeOnly: Schema.optionalKey(Schema.Boolean),
  /**
   * Only board held for an open or in-progress job that has had no board issued: board in
   * and waiting to go to its job.
   */
  boardToIssue: Schema.optionalKey(Schema.Boolean),
  /** Include emptied (closed) pallets. */
  includeClosed: Schema.optionalKey(Schema.Boolean),
};

/** What `listStockMovements` and `pageStockMovements` filter by. */
const listStockMovementsFilters = {
  partId: Schema.optionalKey(RowId),
  palletId: Schema.optionalKey(RowId),
  type: Schema.optionalKey(StockMovementType),
  /** By the day it happened (`movedOn`), as a valuation counts it. */
  from: Schema.optionalKey(IsoDate),
  to: Schema.optionalKey(IsoDate),
};

export class StockRpcs extends RpcGroup.make(
  Rpc.make("listParts", {
    payload: { ...partFilters, ...Paging },
    success: Schema.Array(StockPart),
  }),
  /** `listParts` a page at a time, with no cap. */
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
      /** Board parts derive it from grade and size when omitted. */
      partNo: Schema.optionalKey(Schema.String),
      description: Schema.optionalKey(Schema.String),
      materialId: Schema.optionalKey(RowId),
      deckle16ths: Schema.optionalKey(Sixteenths.check(atMost("sixteenths"))),
      chop16ths: Schema.optionalKey(Sixteenths.check(atMost("sixteenths"))),
      /** Roll parts: the grade, e.g. "40pt chipboard". */
      grade: Schema.optionalKey(Schema.String),
      /** Roll parts (required): width, inches. */
      rollWidthIn: Schema.optionalKey(Positive.check(atMost("inches"))),
      /** Roll parts (required): basis weight, lb per MSF. */
      lbPerMsf: Schema.optionalKey(Positive.check(atMost("weight"))),
      /** Defaults to EAC, LB for a roll (its stock is weighed). */
      unitCode: Schema.optionalKey(Code),
      isStockBoard: Schema.optionalKey(Schema.Boolean),
      /** Board parts: reusable offcuts (trim), never a stock sheet. */
      isTrim: Schema.optionalKey(Schema.Boolean),
      /** Cost per unit: per sheet for board, per lb for a roll. */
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
      /** Finished parts: the most to keep, not under the minimum or re-order level; null = none. */
      maxStock: Schema.optionalKey(Schema.NullOr(Positive.check(atMost("quantity")))),
      active: Schema.optionalKey(Schema.Boolean),
      /** Roll parts only: a corrected basis weight, lb per MSF. */
      lbPerMsf: Schema.optionalKey(Positive.check(atMost("weight"))),
      /** Used in our warehouse (`StockPart.warehouseUse`). */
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
  /** `listPallets` a page at a time, with no cap. */
  Rpc.make("pagePallets", {
    payload: { ...listPalletsFilters, ...PageRequest },
    success: ListPage(StockPallet),
  }),
  Rpc.make("adjustStock", {
    payload: {
      partId: RowId,
      /** Positive adds stock, negative removes it (needs `palletId`). */
      quantityDelta: Schema.Number.check(within("quantity")),
      /** Pallet to change; omit on a positive adjustment to put the stock on a new pallet. */
      palletId: Schema.optionalKey(RowId),
      /**
       * Cost per unit of a new pallet; defaults to a finished part's item cost (its spec's
       * costing at the quantity), else the part's sheet cost.
       */
      unitCost: Schema.optionalKey(NonNegative.check(atMost("price"))),
      reasonCode: Schema.optionalKey(Code),
      reasonText: Schema.String,
      locationCode: Schema.optionalKey(Code),
      palletTypeCode: Schema.optionalKey(Code),
      /** Reference of a new pallet; defaults to "Adjustment". */
      reference: Schema.optionalKey(Schema.String),
      /** Allocate a new pallet to this open job. */
      worksOrderNo: Schema.optionalKey(Schema.Int),
      ...MovedOnField,
      /** Required to adjust shared stock (board, rolls, other bought-in parts). */
      confirmSharedStock: Schema.optionalKey(Schema.Boolean),
    },
    success: StockPallet,
    error: Schema.Union([
      NotFound,
      UnknownReference,
      ValidationFailed,
      InsufficientStock,
      InvalidState,
    ]),
  }),
  /**
   * Adjust Pallet Stock (`PCKt010`): set new quantities on several of a part's pallets and add
   * new pallets, with one reason, all or nothing. Returns the part with its open pallets.
   */
  Rpc.make("adjustPalletStock", {
    payload: {
      partId: RowId,
      /** Pallets whose quantity changes; a pallet given its current quantity is left alone. */
      pallets: Schema.Array(PalletQuantityChange),
      add: Schema.optionalKey(NewPalletsInput),
      reasonCode: Schema.optionalKey(Code),
      reasonText: Schema.String,
      ...MovedOnField,
      /** Required to adjust shared stock (board, rolls, other bought-in parts). */
      confirmSharedStock: Schema.optionalKey(Schema.Boolean),
    },
    success: StockPartDetail,
    error: Schema.Union([
      NotFound,
      UnknownReference,
      ValidationFailed,
      InsufficientStock,
      InvalidState,
    ]),
  }),
  /**
   * Used in warehouse: take stock out for RL's own warehouse team to use. It is recorded as
   * warehouse use (its own movement type, with who and when), apart from count corrections and
   * customer shipments. Takes from `palletId`, or from free pallets oldest first; never from
   * stock allocated to a job. Returns the part with its open pallets.
   */
  Rpc.make("recordWarehouseUse", {
    payload: {
      partId: RowId,
      quantity: Positive.check(atMost("quantity")),
      /** The pallet to take it from; omit to take free stock oldest pallet first. */
      palletId: Schema.optionalKey(RowId),
      /** Optional note for the stock audit, e.g. "Packing bench". */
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
      /** Reference of the new pallet. */
      reference: Schema.optionalKey(Schema.String),
      /** Where the new pallet goes; defaults to the source pallet's location. */
      locationCode: Schema.optionalKey(Code),
      /** The new pallet's warehouse; defaults to the source pallet's. */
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
   * Split a finished pallet: `quantity` comes off it onto a new pallet of the same part, job
   * hold, location, warehouse and cost; the rest stays on the original. Both need a new load
   * tag. The stock history shows the split as a transfer out of the one and into the other.
   * Board is not split: it is kept by the sheet.
   */
  Rpc.make("splitPallet", {
    payload: { palletId: RowId, quantity: Positive.check(atMost("quantity")) },
    success: StockTransferResult,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed, InsufficientStock]),
  }),
  /**
   * Put a whole pallet somewhere else (put it away, or move it). Its part, job, quantity and cost
   * stay as they are, and the stock history shows the move. Board has no location: it is kept by
   * the sheet. Moving it to where it already is changes nothing.
   */
  Rpc.make("movePallet", {
    payload: {
      palletId: RowId,
      locationCode: Code,
      /** Where it was last seen (`PalletMove.from`). */
      from: Schema.optionalKey(Schema.String),
    },
    success: StockPallet,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed, UnknownReference, PalletsMoved]),
  }),
  /** `movePallet` for several pallets at once, all or none; also how a move is undone. */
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
  /** What the load tags of these pallets say, in the order asked; one that is gone is left out. */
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
      /** The job to reserve the pallet for; `null` frees it. */
      worksOrderNo: Schema.NullOr(Schema.Int),
    },
    success: StockPallet,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("listStockMovements", {
    payload: { ...listStockMovementsFilters, ...Paging },
    success: Schema.Array(StockMovement),
  }),
  /** `listStockMovements` a page at a time, with no cap, by the day each happened. */
  Rpc.make("pageStockMovements", {
    payload: {
      ...listStockMovementsFilters,
      /** By the day it happened, the latest first unless `oldestFirst`. */
      oldestFirst: Schema.optionalKey(Schema.Boolean),
      ...PageRequest,
    },
    success: ListPage(StockMovement),
  }),
  Rpc.make("stockValuation", {
    payload: {
      /**
       * End of this day. Left out, it is the stock on hand now (`PartStock`), shipments already
       * made under a later date taken off.
       */
      asAt: Schema.optionalKey(IsoDate),
      kind: Schema.optionalKey(StockPartKind),
      partId: Schema.optionalKey(RowId),
      ...NoCostFilter,
    },
    success: StockValuation,
  }),
  /**
   * Stock adjustments, stocktake variances, warehouse use and trim between two dates (inclusive),
   * totalled by asset account and cause, for the period-end journal. Needs `costs.view`.
   */
  Rpc.make("stockAdjustmentTotals", {
    payload: { from: IsoDate, to: IsoDate },
    success: Schema.Array(StockAdjustmentTotal),
  }),
  Rpc.make("minimumStockList", {
    payload: {
      kind: Schema.optionalKey(StockPartKind),
      /** Defaults to `available`. */
      mode: Schema.optionalKey(MinimumStockMode),
      customerCode: Schema.optionalKey(Schema.String),
      ...PartRangeFields,
      ...StyleField,
    },
    success: Schema.Array(MinimumStockLine),
  }),
  /**
   * Location Stock (`PCKp046`): each part's stock summed per location. The "By part" view of
   * Stock by location (docs/departures.md, "One stock by location screen").
   */
  Rpc.make("locationStock", {
    payload: { ...locationStockFilters, ...Paging },
    success: Schema.Array(LocationStockLine),
  }),
  /** `locationStock` a page at a time, with no cap. */
  Rpc.make("pageLocationStock", {
    payload: { ...locationStockFilters, ...PageRequest },
    success: ListPage(LocationStockLine),
  }),
  /**
   * Customer Location Stock (`PCKp048`): customers' finished stock per part and location, by
   * customer, sales area range and location range. Ranges are inclusive, case ignored.
   */
  Rpc.make("customerLocationStock", {
    payload: { ...customerLocationStockFilters, ...Paging },
    success: Schema.Array(CustomerLocationStockLine),
  }),
  /** `customerLocationStock` a page at a time, with no cap. */
  Rpc.make("pageCustomerLocationStock", {
    payload: { ...customerLocationStockFilters, ...PageRequest },
    success: ListPage(CustomerLocationStockLine),
  }),
  /**
   * Located Stock (`PCKp078`): stock per warehouse and location bin, finished or material. The
   * "By warehouse bin" view of Stock by location.
   */
  Rpc.make("locatedStock", {
    payload: { ...locatedStockFilters, ...Paging },
    success: Schema.Array(LocatedStockLine),
  }),
  /** `locatedStock` a page at a time, with no cap. */
  Rpc.make("pageLocatedStock", {
    payload: { ...locatedStockFilters, ...PageRequest },
    success: ListPage(LocatedStockLine),
  }),
  /**
   * Transfer Customer Location Stock (`PCKt019`): move a customer's finished stock between
   * locations, to and from customer locations, all lines or none. Free pallets move first,
   * oldest first; a pallet allocated to a job keeps its job. Returns the customer's stock at
   * the locations afterwards.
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
