import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  AccountCode,
  AlreadyExists,
  atMost,
  Code,
  InsufficientStock,
  InvalidState,
  IsoDate,
  NonNegative,
  NonNegativeInt,
  NotFound,
  PositiveInt,
  RowId,
  UnknownReference,
  ValidationFailed,
} from "./Common.ts";
import { PurchaseOrder } from "./Purchasing.ts";
import { StockMovementType } from "./Stock.ts";
import { PurchaseRefusals } from "./Surprising.ts";

/**
 * Empty pallets (Trello card 110, docs/empty-pallets.md): the physical pallets finished goods are
 * built on, not finished goods on pallets. Each size is a `pallet_type` code, which items pick; a
 * stocked size is also a stocked part, with on hand, on order, POs and goods in like any part.
 * Booking finished goods onto pallets uses them up.
 */

/** In one count, reuse or take-off. */
export const MAX_PALLET_COUNT = 100_000;

const PalletCount = NonNegativeInt.check(Schema.isLessThanOrEqualTo(MAX_PALLET_COUNT));
const PalletQuantity = PositiveInt.check(Schema.isLessThanOrEqualTo(MAX_PALLET_COUNT));

/** e.g. "40 x 48". */
export const PalletSizeDescription = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(60),
);

/**
 * Enough for the open jobs that will use it and back up to its minimum, less what is on hand and on
 * order, and at least its usual order quantity; 0 when that is already covered. Whole pallets.
 */
export const palletsToOrderQty = (
  size: Pick<EmptyPalletSize, "onHand" | "onOrder" | "minStock" | "demand" | "orderQty">,
): number => {
  const available = Math.max(size.onHand, 0) + size.onOrder;
  const target = size.demand + size.minStock;
  if (available >= target) return 0;
  return Math.ceil(Math.max(target - available, size.orderQty, 1) - 1e-9);
};

/** The last count typed for a size. */
export class PalletCountChange extends Schema.Class<PalletCountChange>("PalletCountChange")({
  at: Schema.Date,
  byName: Schema.String,
  before: Schema.Number,
  after: Schema.Number,
}) {}

export class EmptyPalletSize extends Schema.Class<EmptyPalletSize>("EmptyPalletSize")({
  /** Items pick it. */
  code: Code,
  description: Schema.String,
  /** False once retired: items can no longer pick it. */
  active: Schema.Boolean,
  /** Of an empty one; null when not set. */
  weightKg: Schema.NullOr(Schema.Number),
  /** RL keeps its own stock of it (not "Any", "Own", CHEP or a custom size). */
  stocked: Schema.Boolean,
  /** Null for a size not stocked. */
  partId: Schema.NullOr(RowId),
  partNo: Schema.NullOr(Schema.String),
  supplierCode: Schema.NullOr(Schema.String),
  supplierName: Schema.NullOr(Schema.String),
  /** The supplier's, per pallet; null when none, and without `costs.view`. */
  price: Schema.NullOr(Schema.Number),
  /** On hand plus on order; 0 = none. */
  minStock: Schema.Number,
  /** Usually bought at once; 0 = none. */
  orderQty: Schema.Number,
  onHand: Schema.Number,
  onOrder: Schema.Number,
  /** Open jobs whose item is packed on this size. */
  jobs: Schema.Int,
  /** What those jobs will still use (their quantity over the item's pallet quantity). */
  demand: Schema.Number,
  /** Current versions packed on this size. */
  items: Schema.Int,
  /** On hand plus on order is. */
  belowMin: Schema.Boolean,
  /** Typed on Empty pallets; null when never counted. */
  lastCount: Schema.NullOr(PalletCountChange),
}) {}

export const UpsertPalletSizeInput = Schema.Struct({
  /** Adding a size: refused when the code is taken, so it can't write over that one. */
  create: Schema.optionalKey(Schema.Boolean),
  code: Code,
  description: PalletSizeDescription,
  /** RL keeps its own stock of it: counted, used up and ordered. */
  stocked: Schema.Boolean,
  supplierCode: Schema.optionalKey(Schema.NullOr(AccountCode)),
  /** Per pallet, kept on file (needs a supplier and `costs.view`). */
  price: Schema.optionalKey(Schema.NullOr(NonNegative.check(atMost("price")))),
  minStock: Schema.optionalKey(PalletCount),
  orderQty: Schema.optionalKey(PalletCount),
  weightKg: Schema.optionalKey(Schema.NullOr(NonNegative.check(atMost("weight")))),
  /** False retires the size. */
  active: Schema.optionalKey(Schema.Boolean),
});
export type UpsertPalletSizeInput = typeof UpsertPalletSizeInput.Type;

export const CountEmptyPalletsInput = Schema.Struct({
  code: Code,
  count: PalletCount,
  /**
   * On hand on the screen when the count was typed: refused if stock has moved since, so a count is
   * never laid over a booking nobody saw.
   */
  was: Schema.optionalKey(Schema.Number),
});
export type CountEmptyPalletsInput = typeof CountEmptyPalletsInput.Type;

export const AddReusedPalletsInput = Schema.Struct({
  code: Code,
  quantity: PalletQuantity,
  /** For the stock audit, e.g. the delivery they came on. */
  note: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
});
export type AddReusedPalletsInput = typeof AddReusedPalletsInput.Type;

export const TakeOffEmptyPalletsInput = Schema.Struct({
  code: Code,
  quantity: PalletQuantity,
  /** Broken, used in the warehouse, ... */
  reason: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(200)),
});
export type TakeOffEmptyPalletsInput = typeof TakeOffEmptyPalletsInput.Type;

export class EmptyPalletChange extends Schema.Class<EmptyPalletChange>("EmptyPalletChange")({
  at: Schema.Date,
  type: StockMovementType,
  /** As the stock audit has it: "Empty pallet count", "Job 70001 receipt 3". */
  reference: Schema.String,
  reason: Schema.String,
  byName: Schema.NullOr(Schema.String),
  before: Schema.Number,
  after: Schema.Number,
}) {}

/** It will use pallets of a size. */
export class PalletOrderJob extends Schema.Class<PalletOrderJob>("PalletOrderJob")({
  woNo: Schema.Int,
  customerName: Schema.NullOr(Schema.String),
  partNo: Schema.String,
  dueOn: IsoDate,
  pallets: Schema.Number,
}) {}

export class PalletOrderLine extends Schema.Class<PalletOrderLine>("PalletOrderLine")({
  partId: RowId,
  code: Schema.String,
  description: Schema.String,
  onHand: Schema.Number,
  onOrder: Schema.Number,
  minStock: Schema.Number,
  orderQty: Schema.Number,
  demand: Schema.Number,
  belowMin: Schema.Boolean,
  /** On hand plus on order does not cover the open jobs. */
  shortForJobs: Schema.Boolean,
  /** Due first. */
  jobs: Schema.Array(PalletOrderJob),
  /** `palletsToOrderQty`. */
  quantity: Schema.Number,
  /** The supplier's, on file; null when none, and without `costs.view`. */
  price: Schema.NullOr(Schema.Number),
}) {}

/** From one supplier (null: sizes with no supplier on file). */
export class PalletOrderProposal extends Schema.Class<PalletOrderProposal>("PalletOrderProposal")({
  supplierCode: Schema.NullOr(Schema.String),
  supplierName: Schema.NullOr(Schema.String),
  lines: Schema.Array(PalletOrderLine),
}) {}

export const RaisePalletOrderInput = Schema.Struct({
  supplierCode: AccountCode,
  lines: Schema.Array(
    Schema.Struct({
      partId: RowId,
      quantity: PalletQuantity,
      /** Defaults to the supplier's price on file. */
      price: Schema.optionalKey(NonNegative.check(atMost("price"))),
    }),
  ).check(Schema.isMinLength(1)),
  dueOn: Schema.optionalKey(IsoDate),
  notes: Schema.optionalKey(Schema.String),
});
export type RaisePalletOrderInput = typeof RaisePalletOrderInput.Type;

export class EmptyPalletRpcs extends RpcGroup.make(
  Rpc.make("listPalletSizes", {
    payload: { includeInactive: Schema.optionalKey(Schema.Boolean) },
    success: Schema.Array(EmptyPalletSize),
  }),
  Rpc.make("upsertPalletSize", {
    payload: UpsertPalletSizeInput,
    success: EmptyPalletSize,
    error: Schema.Union([AlreadyExists, UnknownReference, InvalidState, ValidationFailed]),
  }),
  /** The difference is an adjustment. */
  Rpc.make("countEmptyPallets", {
    payload: CountEmptyPalletsInput,
    success: EmptyPalletSize,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /** Kept from deliveries, at no cost. */
  Rpc.make("addReusedPallets", {
    payload: AddReusedPalletsInput,
    success: EmptyPalletSize,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
  /** Broken, or used otherwise. */
  Rpc.make("takeOffEmptyPallets", {
    payload: TakeOffEmptyPalletsInput,
    success: EmptyPalletSize,
    error: Schema.Union([NotFound, InsufficientStock, ValidationFailed]),
  }),
  /** Newest first. */
  Rpc.make("emptyPalletHistory", {
    payload: { code: Code, limit: Schema.optionalKey(PositiveInt) },
    success: Schema.Array(EmptyPalletChange),
    error: NotFound,
  }),
  /** Sizes short for open jobs or below their minimum. */
  Rpc.make("emptyPalletsToOrder", { success: Schema.Array(PalletOrderProposal) }),
  /** One sundry PO; receiving it adds them to stock. */
  Rpc.make("raiseEmptyPalletOrder", {
    payload: RaisePalletOrderInput,
    success: PurchaseOrder,
    error: Schema.Union(PurchaseRefusals),
  }),
).middleware(Authentication) {}
