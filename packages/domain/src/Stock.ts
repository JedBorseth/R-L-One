import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  AlreadyExists,
  Code,
  InsufficientStock,
  InvalidState,
  IsoDate,
  NonNegative,
  NotFound,
  Paging,
  Positive,
  RowId,
  Sixteenths,
  UnknownReference,
  ValidationFailed,
} from "./Common.ts";
import { minimumStockModes, stockMovementTypes, stockPartKinds } from "./literals.ts";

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

export const StockMovementType = Schema.Literals(stockMovementTypes);
export type StockMovementType = typeof StockMovementType.Type;

const stockPartFields = {
  id: RowId,
  partNo: Schema.String,
  kind: StockPartKind,
  description: Schema.String,
  specVersionId: Schema.NullOr(RowId),
  customerCode: Schema.NullOr(Schema.String),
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
  /** Cost of one unit; `null` for staff without `costs.view`. */
  sheetCost: Schema.NullOr(Schema.Number),
  minStock: Schema.Number,
  reorderLevel: Schema.Number,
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
};

/** A part with its stock figures. */
export class StockPart extends Schema.Class<StockPart>("StockPart")(stockPartFields) {}

/** A pallet: the unit stock is held, moved and costed in. Quantity 0 = closed. */
export class StockPallet extends Schema.Class<StockPallet>("StockPallet")({
  id: RowId,
  partId: RowId,
  partNo: Schema.String,
  locationCode: Schema.String,
  palletTypeCode: Schema.NullOr(Schema.String),
  reference: Schema.String,
  quantity: Schema.Number,
  /** `null` for staff without `costs.view`. */
  unitCost: Schema.NullOr(Schema.Number),
  /** The job the pallet is allocated to; `null` = free stock. */
  worksOrderNo: Schema.NullOr(Schema.Int),
  sourceGrnLineId: Schema.NullOr(RowId),
  createdAt: Schema.Date,
  closedAt: Schema.NullOr(Schema.Date),
}) {}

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
  type: StockMovementType,
  quantityDelta: Schema.Number,
  /** `null` for staff without `costs.view`. */
  unitCost: Schema.NullOr(Schema.Number),
  reference: Schema.String,
  reasonCode: Schema.NullOr(Schema.String),
  reasonText: Schema.String,
  /** The part's physical stock after the movement. */
  stockAfter: Schema.Number,
  occurredAt: Schema.Date,
}) {}

export class StockValuationLine extends Schema.Class<StockValuationLine>("StockValuationLine")({
  partId: RowId,
  partNo: Schema.String,
  kind: StockPartKind,
  description: Schema.String,
  quantity: Schema.Number,
  value: Schema.Number,
}) {}

/** Quantity and value per part at the end of `asAt`, rebuilt from the movement ledger. */
export class StockValuation extends Schema.Class<StockValuation>("StockValuation")({
  asAt: IsoDate,
  lines: Schema.Array(StockValuationLine),
  totalValue: Schema.Number,
}) {}

/**
 * Which parts the minimum stock list shows (`PCKp042`): `all` = every part with a minimum;
 * `physical` = physical stock below it; `available` = free stock plus on order below it;
 * `availableLessOrders` = free plus on order less open requirements below it.
 */
export const MinimumStockMode = Schema.Literals(minimumStockModes);
export type MinimumStockMode = typeof MinimumStockMode.Type;

/** A part with a minimum stock level, and how far it is below it. */
export class MinimumStockLine extends Schema.Class<MinimumStockLine>("MinimumStockLine")({
  partId: RowId,
  partNo: Schema.String,
  kind: StockPartKind,
  description: Schema.String,
  customerCode: Schema.NullOr(Schema.String),
  unitCode: Schema.String,
  minStock: Schema.Number,
  reorderLevel: Schema.Number,
  physical: Schema.Number,
  free: Schema.Number,
  onOrder: Schema.Number,
  /** Open requirements: outstanding order lines (finished parts) or open jobs' sheets (board). */
  required: Schema.Number,
  /** `minStock` less the figure the mode compares (free + on order by default); may be <= 0. */
  shortfall: Schema.Number,
}) {}

export class StockTransferResult extends Schema.Class<StockTransferResult>("StockTransferResult")({
  from: StockPallet,
  to: StockPallet,
}) {}

/** Stock and pallets. */
export class StockRpcs extends RpcGroup.make(
  Rpc.make("listParts", {
    payload: {
      kind: Schema.optionalKey(StockPartKind),
      /** Part number or description contains. */
      search: Schema.optionalKey(Schema.String),
      customerCode: Schema.optionalKey(Schema.String),
      materialId: Schema.optionalKey(RowId),
      includeInactive: Schema.optionalKey(Schema.Boolean),
      /** Only parts with physical stock. */
      inStockOnly: Schema.optionalKey(Schema.Boolean),
      ...Paging,
    },
    success: Schema.Array(StockPart),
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
      deckle16ths: Schema.optionalKey(Sixteenths),
      chop16ths: Schema.optionalKey(Sixteenths),
      /** Roll parts: the grade, e.g. "40pt chipboard". */
      grade: Schema.optionalKey(Schema.String),
      /** Roll parts (required): width, inches. */
      rollWidthIn: Schema.optionalKey(Positive),
      /** Roll parts (required): basis weight, lb per MSF. */
      lbPerMsf: Schema.optionalKey(Positive),
      /** Defaults to EAC, LB for a roll (its stock is weighed). */
      unitCode: Schema.optionalKey(Code),
      isStockBoard: Schema.optionalKey(Schema.Boolean),
      /** Cost per unit: per sheet for board, per lb for a roll. */
      sheetCost: Schema.optionalKey(NonNegative),
      minStock: Schema.optionalKey(NonNegative),
      reorderLevel: Schema.optionalKey(NonNegative),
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
      sheetCost: Schema.optionalKey(NonNegative),
      minStock: Schema.optionalKey(NonNegative),
      reorderLevel: Schema.optionalKey(NonNegative),
      active: Schema.optionalKey(Schema.Boolean),
      /** Roll parts only: a corrected basis weight, lb per MSF. */
      lbPerMsf: Schema.optionalKey(Positive),
    },
    success: StockPart,
    error: Schema.Union([NotFound, UnknownReference, ValidationFailed]),
  }),
  Rpc.make("listPallets", {
    payload: {
      partId: Schema.optionalKey(RowId),
      worksOrderNo: Schema.optionalKey(Schema.Int),
      locationCode: Schema.optionalKey(Code),
      /** Only pallets not allocated to a job. */
      freeOnly: Schema.optionalKey(Schema.Boolean),
      /**
       * Only board held for an open or in-progress job that has had no board issued: board in
       * and waiting to go to its job.
       */
      boardToIssue: Schema.optionalKey(Schema.Boolean),
      /** Include emptied (closed) pallets. */
      includeClosed: Schema.optionalKey(Schema.Boolean),
      ...Paging,
    },
    success: Schema.Array(StockPallet),
  }),
  Rpc.make("adjustStock", {
    payload: {
      partId: RowId,
      /** Positive adds stock, negative removes it (needs `palletId`). */
      quantityDelta: Schema.Number,
      /** Pallet to change; omit on a positive adjustment to put the stock on a new pallet. */
      palletId: Schema.optionalKey(RowId),
      /** Cost per unit of a new pallet; defaults to the part's sheet cost. */
      unitCost: Schema.optionalKey(NonNegative),
      reasonCode: Schema.optionalKey(Code),
      reasonText: Schema.String,
      locationCode: Schema.optionalKey(Code),
      palletTypeCode: Schema.optionalKey(Code),
    },
    success: StockPallet,
    error: Schema.Union([NotFound, UnknownReference, ValidationFailed, InsufficientStock]),
  }),
  Rpc.make("transferStock", {
    payload: {
      palletId: RowId,
      quantity: Positive,
      toPartId: RowId,
      /** Reference of the new pallet. */
      reference: Schema.optionalKey(Schema.String),
    },
    success: StockTransferResult,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed, InsufficientStock]),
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
    payload: {
      partId: Schema.optionalKey(RowId),
      palletId: Schema.optionalKey(RowId),
      type: Schema.optionalKey(StockMovementType),
      from: Schema.optionalKey(IsoDate),
      to: Schema.optionalKey(IsoDate),
      ...Paging,
    },
    success: Schema.Array(StockMovement),
  }),
  Rpc.make("stockValuation", {
    payload: {
      /** End of this day; defaults to today. */
      asAt: Schema.optionalKey(IsoDate),
      kind: Schema.optionalKey(StockPartKind),
      partId: Schema.optionalKey(RowId),
    },
    success: StockValuation,
  }),
  Rpc.make("minimumStockList", {
    payload: {
      kind: Schema.optionalKey(StockPartKind),
      /** Defaults to `available`. */
      mode: Schema.optionalKey(MinimumStockMode),
      customerCode: Schema.optionalKey(Schema.String),
    },
    success: Schema.Array(MinimumStockLine),
  }),
).middleware(Authentication) {}
