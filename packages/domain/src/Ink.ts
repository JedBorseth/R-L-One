import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  AccountCode,
  AlreadyExists,
  atMost,
  Code,
  InvalidState,
  IsoDate,
  NonNegative,
  NotFound,
  Positive,
  RowId,
  UnknownReference,
  ValidationFailed,
} from "./Common.ts";
import { PurchaseOrder } from "./Purchasing.ts";
import { PurchaseRefusals } from "./Surprising.ts";

/**
 * docs/ink.md. Each ink colour is a stocked part. Each colour of a print plate links to an ink
 * part, so every job knows the inks its item prints with. Ink is bought on a sundry PO, received in
 * goods in, and booked against the job it was used on as an ordinary material issue.
 */

/** `stock`: always kept, above a minimum. `customer`: bought for one customer's items. */
export const InkType = Schema.Literals(["stock", "customer"]);
export type InkType = typeof InkType.Type;

/** E.g. "GCMI 90 Black", "PMS 185 Red". */
export const InkColour = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(60));

/** Litres. Staff can pick pounds or kilograms instead. */
export const DEFAULT_INK_UNIT = "LTR";

/** RL buys ink in 20 litre pails. */
export const DEFAULT_PAIL_SIZE = 20;

export const defaultPailSize = (unitCode: string): number =>
  unitCode === "LTR" ? DEFAULT_PAIL_SIZE : 0;

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * To two places (50 L of 20 L pails is 2.5); null for an ink not bought in pails (`pailSize` 0).
 */
export const inkPails = (qty: number, pailSize: number): number | null =>
  pailSize > 0 ? Math.round((qty / pailSize) * 100) / 100 : null;

/** In the ink's unit (3 pails of 20 L is 60 L). */
export const pailsToQty = (pails: number, pailSize: number): number => round3(pails * pailSize);

/** What a count can add to its full pails. */
export const PART_PAILS = [0, 0.25, 0.5, 0.75] as const;

/**
 * 50 L of 20 L pails is 2 full and a half. The part pail is the nearest quarter at or below what is
 * left, so a count read back never shows more than is there. Null when not bought in pails.
 */
export const countAsPails = (
  qty: number,
  pailSize: number,
): { readonly full: number; readonly part: number } | null => {
  if (pailSize <= 0) return null;
  const pails = qty / pailSize + 1e-6;
  const full = Math.floor(pails);
  return { full, part: Math.floor((pails - full) * 4) / 4 };
};

/** Without a count before an ink is flagged as due one, unless the company sets another. */
export const DEFAULT_INK_COUNT_DAYS = 30;

/** Unchanged for an ink not bought in pails. */
export const roundUpToPails = (qty: number, pailSize: number): number =>
  pailSize > 0 ? pailsToQty(Math.ceil(qty / pailSize - 1e-6), pailSize) : qty;

/**
 * With no usual amount per job (`jobQty` 0), any ink at all covers the jobs. Shared by the server's
 * SQL (`inkSql.ts`) and the screens.
 */
export const inkCovers = (stock: number, jobs: number, jobQty: number): boolean =>
  jobs === 0 || (jobQty > 0 ? stock >= jobs * jobQty : stock > 0);

/**
 * Enough for the ink's open jobs and, for stock ink, back up to its minimum (or its re-order level,
 * when that is higher), less what is free and on order; at least its order quantity, and at least
 * one unit when it is short but no amount per job is set. Whole units, and whole pails for an ink
 * bought in pails; 0 when nothing is short.
 */
export const inkToOrderQty = (ink: {
  readonly inkType: InkType;
  readonly free: number;
  readonly onOrder: number;
  readonly minStock: number;
  readonly reorderLevel: number;
  readonly jobs: number;
  readonly jobQty: number;
  readonly orderQty: number;
  /** 0 or absent when it is not bought in pails. */
  readonly pailSize?: number;
}): number => {
  const available = ink.free + ink.onOrder;
  const isStock = ink.inkType === "stock";
  const belowMin =
    isStock &&
    ((ink.minStock > 0 && available < ink.minStock) ||
      (ink.reorderLevel > 0 && available <= ink.reorderLevel));
  const shortForJobs = !inkCovers(available, ink.jobs, ink.jobQty);
  if (!belowMin && !shortForJobs) return 0;
  const target = ink.jobs * ink.jobQty + (isStock ? Math.max(ink.minStock, ink.reorderLevel) : 0);
  const qty = Math.max(target - available, ink.orderQty, 1);
  const pailSize = ink.pailSize ?? 0;
  return pailSize > 0 ? roundUpToPails(qty, pailSize) : Math.ceil(qty - 1e-9);
};

export class Ink extends Schema.Class<Ink>("Ink")({
  partId: RowId,
  partNo: Schema.String,
  colour: Schema.String,
  inkType: InkType,
  /** For customer ink. */
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  supplierCode: Schema.NullOr(Schema.String),
  supplierName: Schema.NullOr(Schema.String),
  /**
   * On file with the supplier, per `priceUnitCode`: an ink PO line takes it. Null without
   * `costs.view`.
   */
  price: Schema.NullOr(Schema.Number),
  priceUnitCode: Schema.NullOr(Schema.String),
  /** The supplier's own code for the ink. */
  supplierRef: Schema.String,
  /** Litres (LTR) unless set (LB, KG). */
  unitCode: Schema.String,
  /** In `unitCode`; 0 = not bought in pails. */
  pailSize: Schema.Number,
  /** Stock ink: the least to keep (free plus on order). Customer ink: 0. */
  minStock: Schema.Number,
  /** Free plus on order, at or below; 0 = at the minimum. */
  reorderLevel: Schema.Number,
  /** What one job usually takes; 0 = not known, so any ink on hand will do for a job. */
  jobQty: Schema.Number,
  /** The least to buy at once. */
  orderQty: Schema.Number,
  physical: Schema.Number,
  /** Not held for a job. */
  free: Schema.Number,
  onOrder: Schema.Number,
  /** Net of returns. */
  usedLast90: Schema.Number,
  /** Still to print with it, none booked yet. */
  jobs: Schema.Int,
  /** `jobs` × `jobQty`. */
  demand: Schema.Number,
  /** Numbers of those with a colour linked to it. */
  plates: Schema.Array(Schema.String),
  /** Stock ink: free plus on order below the minimum, or at or below the re-order level. */
  belowMin: Schema.Boolean,
  /** Free plus on order does not cover its open jobs: Ink to order. */
  shortForJobs: Schema.Boolean,
  /** What is free does not cover its open jobs, but what is on order does. */
  waitingForOrder: Schema.Boolean,
  active: Schema.Boolean,
  /** By `countInk`; null if never. */
  lastCountedAt: Schema.NullOr(Schema.Date),
  lastCountedByName: Schema.NullOr(Schema.String),
}) {}

export const ListInksQuery = Schema.Struct({
  includeInactive: Schema.optionalKey(Schema.Boolean),
  inkType: Schema.optionalKey(InkType),
});
export type ListInksQuery = typeof ListInksQuery.Type;

export const UpsertInkInput = Schema.Struct({
  /** Omit to add an ink (a new part). */
  partId: Schema.optionalKey(RowId),
  /** New inks only; defaults to "INK " and the colour. */
  partNo: Schema.optionalKey(Schema.String),
  colour: InkColour,
  inkType: InkType,
  /** For customer ink, and optional. */
  customerCode: Schema.optionalKey(Schema.NullOr(AccountCode)),
  supplierCode: Schema.optionalKey(Schema.NullOr(AccountCode)),
  /** Per unit, kept on file for the supplier (needs one); null removes it. Needs `costs.view`. */
  price: Schema.optionalKey(Schema.NullOr(NonNegative.check(atMost("price")))),
  supplierRef: Schema.optionalKey(Schema.String),
  /** Defaults to litres (LTR) for a new ink. */
  unitCode: Schema.optionalKey(Code),
  /** In the ink's unit; 0 = not bought in pails. A new ink in litres defaults to 20. */
  pailSize: Schema.optionalKey(NonNegative.check(atMost("quantity"))),
  /** Stock ink only. */
  minStock: Schema.optionalKey(NonNegative.check(atMost("quantity"))),
  reorderLevel: Schema.optionalKey(NonNegative.check(atMost("quantity"))),
  jobQty: Schema.optionalKey(NonNegative.check(atMost("quantity"))),
  orderQty: Schema.optionalKey(NonNegative.check(atMost("quantity"))),
  active: Schema.optionalKey(Schema.Boolean),
});
export type UpsertInkInput = typeof UpsertInkInput.Type;

export class PlateInk extends Schema.Class<PlateInk>("PlateInk")({
  /** As the plate lists it. */
  colour: Schema.String,
  /** Null when the colour is not linked yet. */
  partId: Schema.NullOr(RowId),
  partNo: Schema.NullOr(Schema.String),
  inkColour: Schema.NullOr(Schema.String),
  inkType: Schema.NullOr(InkType),
  unitCode: Schema.NullOr(Schema.String),
}) {}

export class PlateInks extends Schema.Class<PlateInks>("PlateInks")({
  toolingId: RowId,
  number: Schema.String,
  colours: Schema.Array(PlateInk),
}) {}

export const SetPlateInksInput = Schema.Struct({
  toolingId: RowId,
  /** Colours left out keep their link. */
  links: Schema.Array(
    Schema.Struct({ colour: Schema.NonEmptyString, partId: Schema.NullOr(RowId) }),
  ),
});
export type SetPlateInksInput = typeof SetPlateInksInput.Type;

/**
 * `in`: free stock covers its open jobs; `on_order`: what is on order does (`late` once due before
 * today); `to_order`: not enough on hand or on order; `booked`: already booked against this job.
 */
export const JobInkState = Schema.Literals(["in", "on_order", "late", "to_order", "booked"]);
export type JobInkState = typeof JobInkState.Type;

export class JobInk extends Schema.Class<JobInk>("JobInk")({
  partId: RowId,
  partNo: Schema.String,
  /** The ink's. */
  colour: Schema.String,
  plateColour: Schema.String,
  inkType: InkType,
  unitCode: Schema.String,
  free: Schema.Number,
  onOrder: Schema.Number,
  jobQty: Schema.Number,
  /** Against this job, net of returns. */
  bookedQty: Schema.Number,
  state: JobInkState,
  /** The earliest open PO line, while it is on order. */
  poNo: Schema.NullOr(Schema.Int),
  dueOn: Schema.NullOr(IsoDate),
}) {}

/** From its item's plate. */
export class JobInks extends Schema.Class<JobInks>("JobInks")({
  woNo: Schema.Int,
  /** Null when its item names none. */
  plateNumber: Schema.NullOr(Schema.String),
  /** In the tooling register, and not retired. */
  plateFound: Schema.Boolean,
  /** Of the plate, not linked to an ink yet. */
  unlinkedColours: Schema.Array(Schema.String),
  inks: Schema.Array(JobInk),
}) {}

export class InkOrderJob extends Schema.Class<InkOrderJob>("InkOrderJob")({
  woNo: Schema.Int,
  customerName: Schema.NullOr(Schema.String),
  partNo: Schema.String,
  dueOn: IsoDate,
  /** Its earliest unfinished operation's; null = unplanned. */
  runOn: Schema.NullOr(IsoDate),
}) {}

export const inkNeededOn = (job: { readonly dueOn: IsoDate; readonly runOn: IsoDate | null }) =>
  job.runOn ?? job.dueOn;

export class InkOrderLine extends Schema.Class<InkOrderLine>("InkOrderLine")({
  partId: RowId,
  partNo: Schema.String,
  colour: Schema.String,
  inkType: InkType,
  customerName: Schema.NullOr(Schema.String),
  unitCode: Schema.String,
  /** 0 = not bought in pails, else `quantity` is whole pails. */
  pailSize: Schema.Number,
  /** Every open pallet, held for a job or not. */
  physical: Schema.Number,
  /** Not held for a job: what the proposal counts. */
  free: Schema.Number,
  onOrder: Schema.Number,
  minStock: Schema.Number,
  demand: Schema.Number,
  belowMin: Schema.Boolean,
  shortForJobs: Schema.Boolean,
  lastCountedAt: Schema.NullOr(Schema.Date),
  lastCountedByName: Schema.NullOr(Schema.String),
  /** Still to print with it, needed first (`inkNeededOn`). */
  jobs: Schema.Array(InkOrderJob),
  /** `inkToOrderQty`, in `unitCode`. */
  quantity: Schema.Number,
  /** On file with the supplier; null without `costs.view`. */
  price: Schema.NullOr(Schema.Number),
}) {}

/** From one supplier (null: inks with no supplier on file). */
export class InkOrderProposal extends Schema.Class<InkOrderProposal>("InkOrderProposal")({
  supplierCode: Schema.NullOr(Schema.String),
  supplierName: Schema.NullOr(Schema.String),
  lines: Schema.Array(InkOrderLine),
}) {}

/**
 * An ink with no supplier on file takes `supplierCode`, so it is ordered from them next time too.
 */
export const RaiseInkOrderInput = Schema.Struct({
  supplierCode: AccountCode,
  lines: Schema.Array(
    Schema.Struct({
      partId: RowId,
      quantity: Positive.check(atMost("quantity")),
      /** Defaults to the supplier's price on file. */
      price: Schema.optionalKey(NonNegative.check(atMost("price"))),
    }),
  ).check(Schema.isMinLength(1)),
  dueOn: Schema.optionalKey(IsoDate),
  notes: Schema.optionalKey(Schema.String),
});
export type RaiseInkOrderInput = typeof RaiseInkOrderInput.Type;

/**
 * `quantity` replaces on hand, in the ink's unit; `was` is the on hand the screen showed when it
 * was typed, so a count is refused if stock moved in the meantime.
 */
export const CountInkInput = Schema.Struct({
  partId: RowId,
  quantity: NonNegative.check(atMost("quantity")),
  was: NonNegative,
  note: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
});
export type CountInkInput = typeof CountInkInput.Type;

export class InkRpcs extends RpcGroup.make(
  Rpc.make("listInks", { payload: ListInksQuery, success: Schema.Array(Ink) }),
  Rpc.make("upsertInk", {
    payload: UpsertInkInput,
    success: Ink,
    error: Schema.Union([NotFound, AlreadyExists, UnknownReference, ValidationFailed]),
  }),
  Rpc.make("listPlateInks", {
    payload: { toolingId: RowId },
    success: PlateInks,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
  Rpc.make("setPlateInks", {
    payload: SetPlateInksInput,
    success: PlateInks,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
  /** `asOf` (default today) dates late POs. */
  Rpc.make("jobInks", {
    payload: { woNo: Schema.Int, asOf: Schema.optionalKey(IsoDate) },
    success: JobInks,
    error: NotFound,
  }),
  /** Short for open jobs, or stock ink below its minimum, by supplier. */
  Rpc.make("inkToOrder", { success: Schema.Array(InkOrderProposal) }),
  /** A sundry PO, at the price on file unless a price is typed. */
  Rpc.make("raiseInkOrder", {
    payload: RaiseInkOrderInput,
    success: PurchaseOrder,
    error: Schema.Union(PurchaseRefusals),
  }),
  /**
   * As stock adjustments (old and new amounts in the reason), kept as the ink's last count. Past
   * job costs are not touched.
   */
  Rpc.make("countInk", {
    payload: CountInkInput,
    success: Ink,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
).middleware(Authentication) {}
