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
import { NeedsConfirming } from "./Surprising.ts";

/**
 * Empty pallets (Trello card 110, docs/empty-pallets.md): the physical pallets finished goods
 * are built on (40 x 48, 40 x 72, ...), not finished goods on pallets. Each pallet size is a
 * `pallet_type` code, which items pick. A stocked size is also a stocked part, so it has on
 * hand, on order, POs and goods in like any part. Staff correct the count, add pallets reused
 * from deliveries and take off broken ones; booking finished goods onto pallets uses them up.
 */

/** The most pallets one count, reuse or take-off may name. */
export const MAX_PALLET_COUNT = 100_000;

const PalletCount = NonNegativeInt.pipe(Schema.check(Schema.isLessThanOrEqualTo(MAX_PALLET_COUNT)));
const PalletQuantity = PositiveInt.pipe(Schema.check(Schema.isLessThanOrEqualTo(MAX_PALLET_COUNT)));

/** A size's description, e.g. "40 x 48". */
export const PalletSizeDescription = Schema.Trimmed.check(
  Schema.isNonEmpty(),
  Schema.isMaxLength(60),
);

/**
 * What to order of one size: enough for the open jobs that will use it and back up to its
 * minimum, less what is on hand and on order, and at least its usual order quantity; 0 when on
 * hand plus on order already covers both. Whole pallets.
 */
export const palletsToOrderQty = (size: {
  readonly onHand: number;
  readonly onOrder: number;
  readonly minStock: number;
  readonly demand: number;
  readonly orderQty: number;
}): number => {
  const available = Math.max(size.onHand, 0) + size.onOrder;
  const target = size.demand + size.minStock;
  if (available >= target) return 0;
  return Math.ceil(Math.max(target - available, size.orderQty, 1) - 1e-9);
};

/** The last count typed for a size: who, when, and what it went from and to. */
export class PalletCountChange extends Schema.Class<PalletCountChange>("PalletCountChange")({
  at: Schema.Date,
  byName: Schema.String,
  before: Schema.Number,
  after: Schema.Number,
}) {}

/** A pallet size, with its stock when RL stocks it. */
export class EmptyPalletSize extends Schema.Class<EmptyPalletSize>("EmptyPalletSize")({
  /** The `pallet_type` code items pick. */
  code: Code,
  description: Schema.String,
  /** False once retired: items can no longer pick it. */
  active: Schema.Boolean,
  /** What an empty one weighs, in kilograms; null when not set. */
  weightKg: Schema.NullOr(Schema.Number),
  /** RL keeps its own stock of it (not "Any", "Own", CHEP or a custom size). */
  stocked: Schema.Boolean,
  /** The stocked part; null for a size not stocked. */
  partId: Schema.NullOr(RowId),
  partNo: Schema.NullOr(Schema.String),
  supplierCode: Schema.NullOr(Schema.String),
  supplierName: Schema.NullOr(Schema.String),
  /** The supplier's price per pallet on file; null when none, and without `costs.view`. */
  price: Schema.NullOr(Schema.Number),
  /** The least to keep on hand plus on order; 0 = none. */
  minStock: Schema.Number,
  /** The usual quantity bought at once; 0 = none. */
  orderQty: Schema.Number,
  onHand: Schema.Number,
  /** Outstanding on open PO lines. */
  onOrder: Schema.Number,
  /** Open jobs whose item is packed on this size. */
  jobs: Schema.Int,
  /** The pallets those jobs will still use (their quantity over the item's pallet quantity). */
  demand: Schema.Number,
  /** Items (current versions) packed on this size. */
  items: Schema.Int,
  /** On hand plus on order below the minimum. */
  belowMin: Schema.Boolean,
  /** The last count typed on Empty pallets; null when never counted. */
  lastCount: Schema.NullOr(PalletCountChange),
}) {}

export const UpsertPalletSizeInput = Schema.Struct({
  /** Adding a size: refused when the code is taken, so it can't write over that one. */
  create: Schema.optionalKey(Schema.Boolean),
  /** The code items pick; a new code adds a size. */
  code: Code,
  description: PalletSizeDescription,
  /** Keep RL's own stock of it: count it, use it up and order it. */
  stocked: Schema.Boolean,
  supplierCode: Schema.optionalKey(Schema.NullOr(AccountCode)),
  /** The supplier's price per pallet, kept on file (needs a supplier and `costs.view`). */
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
  /** The pallets counted. */
  count: PalletCount,
  /**
   * What the screen showed on hand when the count was typed: refused if stock has moved since,
   * so a count is never laid over a booking nobody saw.
   */
  was: Schema.optionalKey(Schema.Number),
});
export type CountEmptyPalletsInput = typeof CountEmptyPalletsInput.Type;

export const AddReusedPalletsInput = Schema.Struct({
  code: Code,
  quantity: PalletQuantity,
  /** Optional note for the stock audit, e.g. the delivery they came on. */
  note: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
});
export type AddReusedPalletsInput = typeof AddReusedPalletsInput.Type;

export const TakeOffEmptyPalletsInput = Schema.Struct({
  code: Code,
  quantity: PalletQuantity,
  /** Why: broken, used in the warehouse, ... */
  reason: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(200)),
});
export type TakeOffEmptyPalletsInput = typeof TakeOffEmptyPalletsInput.Type;

/** One change to a size's stock: a count, pallets used or reused, a receipt, ... */
export class EmptyPalletChange extends Schema.Class<EmptyPalletChange>("EmptyPalletChange")({
  at: Schema.Date,
  type: StockMovementType,
  /** What it was, as the stock audit has it: "Empty pallet count", "Job 70001 receipt 3". */
  reference: Schema.String,
  reason: Schema.String,
  byName: Schema.NullOr(Schema.String),
  before: Schema.Number,
  after: Schema.Number,
}) {}

/** An open job that will use pallets of a size. */
export class PalletOrderJob extends Schema.Class<PalletOrderJob>("PalletOrderJob")({
  woNo: Schema.Int,
  customerName: Schema.NullOr(Schema.String),
  partNo: Schema.String,
  dueOn: IsoDate,
  pallets: Schema.Number,
}) {}

/** One size to order, and why. */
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
  /** The open jobs that will use it, due first. */
  jobs: Schema.Array(PalletOrderJob),
  /** Proposed (`palletsToOrderQty`). */
  quantity: Schema.Number,
  /** The supplier's price on file; null when none, and without `costs.view`. */
  price: Schema.NullOr(Schema.Number),
}) {}

/** The sizes to order from one supplier (null: sizes with no supplier on file). */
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
  ).pipe(Schema.check(Schema.isMinLength(1))),
  dueOn: Schema.optionalKey(IsoDate),
  notes: Schema.optionalKey(Schema.String),
});
export type RaisePalletOrderInput = typeof RaisePalletOrderInput.Type;

export class EmptyPalletRpcs extends RpcGroup.make(
  /** Every pallet size, with its stock, minimum, supplier and what open jobs need. */
  Rpc.make("listPalletSizes", {
    payload: { includeInactive: Schema.optionalKey(Schema.Boolean) },
    success: Schema.Array(EmptyPalletSize),
  }),
  /** Adds a pallet size or changes one: its description, whether it is stocked, and so on. */
  Rpc.make("upsertPalletSize", {
    payload: UpsertPalletSizeInput,
    success: EmptyPalletSize,
    error: Schema.Union([AlreadyExists, UnknownReference, InvalidState, ValidationFailed]),
  }),
  /** Sets a stocked size's count: the difference is an adjustment, with who and when. */
  Rpc.make("countEmptyPallets", {
    payload: CountEmptyPalletsInput,
    success: EmptyPalletSize,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /** Adds pallets kept from deliveries to a size's stock, at no cost. */
  Rpc.make("addReusedPallets", {
    payload: AddReusedPalletsInput,
    success: EmptyPalletSize,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
  /** Takes broken pallets, or pallets used otherwise, off a size's stock, with the reason. */
  Rpc.make("takeOffEmptyPallets", {
    payload: TakeOffEmptyPalletsInput,
    success: EmptyPalletSize,
    error: Schema.Union([NotFound, InsufficientStock, ValidationFailed]),
  }),
  /** A stocked size's changes, newest first. */
  Rpc.make("emptyPalletHistory", {
    payload: { code: Code, limit: Schema.optionalKey(PositiveInt) },
    success: Schema.Array(EmptyPalletChange),
    error: NotFound,
  }),
  /** Pallets to order: sizes short for open jobs or below their minimum, by supplier. */
  Rpc.make("emptyPalletsToOrder", { success: Schema.Array(PalletOrderProposal) }),
  /** Raises one sundry PO to a supplier for the sizes given; receiving it adds them to stock. */
  Rpc.make("raiseEmptyPalletOrder", {
    payload: RaisePalletOrderInput,
    success: PurchaseOrder,
    error: Schema.Union([
      NeedsConfirming,
      NotFound,
      UnknownReference,
      InvalidState,
      ValidationFailed,
    ]),
  }),
).middleware(Authentication) {}
