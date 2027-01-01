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
import { NeedsConfirming } from "./Surprising.ts";

/**
 * Ink (Trello card "Ink: stock tracking and ordering", docs/ink.md). Each ink colour is a
 * stocked part with on hand, on order and usage. Stock ink is kept above a minimum; customer
 * ink is bought for one customer's items as their jobs need it. Each colour of a print plate
 * links to an ink part, so every job knows the inks its item prints with. Ink is bought on a
 * sundry PO at the supplier's price on file, received to stock in goods in, and booked against
 * the job it was used on (an ordinary material issue), so stock comes down and it is costed.
 */

/** `stock`: always kept, above a minimum. `customer`: bought for one customer's items. */
export const InkType = Schema.Literals(["stock", "customer"]);
export type InkType = typeof InkType.Type;

/** An ink colour's name, e.g. "GCMI 90 Black", "PMS 185 Red". */
export const InkColour = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(60));

/** The unit a new ink is stocked in: litres. Staff can pick pounds or kilograms instead. */
export const DEFAULT_INK_UNIT = "LTR";

/** What one pail holds: RL buys ink in 20 litre pails. */
export const DEFAULT_PAIL_SIZE = 20;

/** A new ink's pail size in `unitCode`: a 20 litre pail for ink in litres, else none (0). */
export const defaultPailSize = (unitCode: string): number =>
  unitCode === "LTR" ? DEFAULT_PAIL_SIZE : 0;

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * `qty` of an ink (in its unit) as pails of `pailSize`, to two places (50 L of 20 L pails is
 * 2.5); null for an ink not bought in pails (`pailSize` 0). The one place pails are worked out.
 */
export const inkPails = (qty: number, pailSize: number): number | null =>
  pailSize > 0 ? Math.round((qty / pailSize) * 100) / 100 : null;

/** `pails` pails of `pailSize` in the ink's unit (3 pails of 20 L is 60 L). */
export const pailsToQty = (pails: number, pailSize: number): number => round3(pails * pailSize);

/** The part pail a count can add to its full pails: none, a quarter, a half, three quarters. */
export const PART_PAILS = [0, 0.25, 0.5, 0.75] as const;

/**
 * An ink count as full pails and a part pail (`PART_PAILS`), with what is left over: 50 L of
 * 20 L pails is 2 full and a half. The part pail is the nearest quarter at or below what is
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

/** Days without a count before an ink is flagged as due one, unless the company sets another. */
export const DEFAULT_INK_COUNT_DAYS = 30;

/** `qty` rounded up to whole pails; unchanged for an ink not bought in pails. */
export const roundUpToPails = (qty: number, pailSize: number): number =>
  pailSize > 0 ? pailsToQty(Math.ceil(qty / pailSize - 1e-6), pailSize) : qty;

/**
 * Whether `stock` covers `jobs` open jobs that each use `jobQty` (one ink's figures): with no
 * usual amount per job (`jobQty` 0), any ink at all covers them. Shared by the server's SQL
 * (`inkSql.ts`) and the screens.
 */
export const inkCovers = (stock: number, jobs: number, jobQty: number): boolean =>
  jobs === 0 || (jobQty > 0 ? stock >= jobs * jobQty : stock > 0);

/**
 * What to order of one ink: enough for its open jobs and, for stock ink, back up to its
 * minimum (or its re-order level, when that is higher), less what is free and on order; at
 * least its order quantity, and at least one unit when it is short but no amount per job is
 * set. Whole units, and whole pails for an ink bought in pails (`pailSize`); 0 when nothing is
 * short.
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
  /** What a pail holds; 0 or absent when it is not bought in pails. */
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

/** An ink part with its stock figures and what open jobs need of it. */
export class Ink extends Schema.Class<Ink>("Ink")({
  partId: RowId,
  partNo: Schema.String,
  colour: Schema.String,
  inkType: InkType,
  /** Customer ink: whose. */
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  /** The supplier it is bought from. */
  supplierCode: Schema.NullOr(Schema.String),
  supplierName: Schema.NullOr(Schema.String),
  /**
   * The supplier's price per `priceUnitCode` on file (`supplier_part_prices`): an ink PO line
   * takes it. Null when none is on file, and without `costs.view`.
   */
  price: Schema.NullOr(Schema.Number),
  priceUnitCode: Schema.NullOr(Schema.String),
  /** The supplier's own code for the ink. */
  supplierRef: Schema.String,
  /** What it is stocked in: litres (LTR) unless set (LB, KG). */
  unitCode: Schema.String,
  /** What one pail holds, in `unitCode`; 0 = not bought in pails. */
  pailSize: Schema.Number,
  /** Stock ink: the least to keep (free plus on order). Customer ink: 0. */
  minStock: Schema.Number,
  /** Re-order at or below this (free plus on order); 0 = at the minimum. */
  reorderLevel: Schema.Number,
  /** What one job usually takes; 0 = not known, so any ink on hand will do for a job. */
  jobQty: Schema.Number,
  /** The least to buy at once; 0 = no least. */
  orderQty: Schema.Number,
  physical: Schema.Number,
  /** On hand less what is held for a job. */
  free: Schema.Number,
  /** Outstanding on open PO lines. */
  onOrder: Schema.Number,
  /** Booked against jobs in the last 90 days, net of returns. */
  usedLast90: Schema.Number,
  /** Open jobs still to print with it: their item's plate prints with it, none booked yet. */
  jobs: Schema.Int,
  /** What those jobs need: jobs x the amount per job (0 when that is not set). */
  demand: Schema.Number,
  /** The print plates (numbers) with a colour linked to it. */
  plates: Schema.Array(Schema.String),
  /** Stock ink: free plus on order below the minimum, or at or below the re-order level. */
  belowMin: Schema.Boolean,
  /** Free plus on order does not cover its open jobs: Ink to order. */
  shortForJobs: Schema.Boolean,
  /** Free stock does not cover its open jobs, but what is on order does. */
  waitingForOrder: Schema.Boolean,
  active: Schema.Boolean,
  /** When on hand was last counted (`countInk`); null if never. */
  lastCountedAt: Schema.NullOr(Schema.Date),
  lastCountedByName: Schema.NullOr(Schema.String),
}) {}

export const ListInksQuery = Schema.Struct({
  /** Include inks no longer used (inactive parts). */
  includeInactive: Schema.optionalKey(Schema.Boolean),
  inkType: Schema.optionalKey(InkType),
});
export type ListInksQuery = typeof ListInksQuery.Type;

export const UpsertInkInput = Schema.Struct({
  /** The ink's part; omit to add an ink (a new part). */
  partId: Schema.optionalKey(RowId),
  /** New inks only: the part number; defaults to "INK " and the colour. */
  partNo: Schema.optionalKey(Schema.String),
  colour: InkColour,
  inkType: InkType,
  /** Customer ink: whose (optional). Stock ink takes none. */
  customerCode: Schema.optionalKey(Schema.NullOr(AccountCode)),
  supplierCode: Schema.optionalKey(Schema.NullOr(AccountCode)),
  /**
   * The supplier's price per unit, kept on file for the supplier (needs a supplier); null
   * removes it. Needs `costs.view`.
   */
  price: Schema.optionalKey(Schema.NullOr(NonNegative.check(atMost("price")))),
  supplierRef: Schema.optionalKey(Schema.String),
  /** Defaults to litres (LTR) for a new ink. */
  unitCode: Schema.optionalKey(Code),
  /**
   * What one pail holds, in the ink's unit; 0 = not bought in pails. A new ink in litres
   * defaults to a 20 litre pail.
   */
  pailSize: Schema.optionalKey(NonNegative.check(atMost("quantity"))),
  /** Stock ink only. */
  minStock: Schema.optionalKey(NonNegative.check(atMost("quantity"))),
  reorderLevel: Schema.optionalKey(NonNegative.check(atMost("quantity"))),
  jobQty: Schema.optionalKey(NonNegative.check(atMost("quantity"))),
  orderQty: Schema.optionalKey(NonNegative.check(atMost("quantity"))),
  active: Schema.optionalKey(Schema.Boolean),
});
export type UpsertInkInput = typeof UpsertInkInput.Type;

/** One colour of a plate set and the ink it prints with. */
export class PlateInk extends Schema.Class<PlateInk>("PlateInk")({
  /** As the plate lists it. */
  colour: Schema.String,
  /** The linked ink; null when the colour is not linked yet. */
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
  /** Every colour of the plate to link or unlink; colours left out keep their link. */
  links: Schema.Array(
    Schema.Struct({ colour: Schema.NonEmptyString, partId: Schema.NullOr(RowId) }),
  ),
});
export type SetPlateInksInput = typeof SetPlateInksInput.Type;

/**
 * Where one of a job's inks is: `in` (free stock covers its open jobs), `on_order` (what is on
 * order covers them; `late` once due before today), `to_order` (not enough on hand or on
 * order), or `booked` (ink already booked against this job).
 */
export const JobInkState = Schema.Literals(["in", "on_order", "late", "to_order", "booked"]);
export type JobInkState = typeof JobInkState.Type;

export class JobInk extends Schema.Class<JobInk>("JobInk")({
  partId: RowId,
  partNo: Schema.String,
  /** The ink's colour. */
  colour: Schema.String,
  /** The plate colour that links to it. */
  plateColour: Schema.String,
  inkType: InkType,
  unitCode: Schema.String,
  free: Schema.Number,
  onOrder: Schema.Number,
  jobQty: Schema.Number,
  /** Booked against this job, net of returns. */
  bookedQty: Schema.Number,
  state: JobInkState,
  /** The earliest open PO line for the ink, while it is on order. */
  poNo: Schema.NullOr(Schema.Int),
  dueOn: Schema.NullOr(IsoDate),
}) {}

/** The inks a job prints with, from its item's plate. */
export class JobInks extends Schema.Class<JobInks>("JobInks")({
  woNo: Schema.Int,
  /** The plate number its item names; null when it names none. */
  plateNumber: Schema.NullOr(Schema.String),
  /** The plate is in the tooling register (and not retired). */
  plateFound: Schema.Boolean,
  /** Plate colours not linked to an ink yet. */
  unlinkedColours: Schema.Array(Schema.String),
  inks: Schema.Array(JobInk),
}) {}

/** An open job waiting on an ink. */
export class InkOrderJob extends Schema.Class<InkOrderJob>("InkOrderJob")({
  woNo: Schema.Int,
  customerName: Schema.NullOr(Schema.String),
  partNo: Schema.String,
  dueOn: IsoDate,
  /** The first day it is planned to run (its earliest unfinished operation); null = unplanned. */
  runOn: Schema.NullOr(IsoDate),
}) {}

/** The day a job needs its ink by: the day it is planned to run, else its due date. */
export const inkNeededOn = (job: { readonly dueOn: IsoDate; readonly runOn: IsoDate | null }) =>
  job.runOn ?? job.dueOn;

/** One ink to order, and why. */
export class InkOrderLine extends Schema.Class<InkOrderLine>("InkOrderLine")({
  partId: RowId,
  partNo: Schema.String,
  colour: Schema.String,
  inkType: InkType,
  customerName: Schema.NullOr(Schema.String),
  unitCode: Schema.String,
  /** What one pail holds; 0 = not bought in pails, else `quantity` is whole pails. */
  pailSize: Schema.Number,
  /** On hand: every open pallet, held for a job or not. */
  physical: Schema.Number,
  /** On hand less what is held for a job: what the proposal counts. */
  free: Schema.Number,
  onOrder: Schema.Number,
  minStock: Schema.Number,
  demand: Schema.Number,
  belowMin: Schema.Boolean,
  shortForJobs: Schema.Boolean,
  lastCountedAt: Schema.NullOr(Schema.Date),
  lastCountedByName: Schema.NullOr(Schema.String),
  /** The open jobs still to print with it, needed first (planned day, else due date). */
  jobs: Schema.Array(InkOrderJob),
  /** Proposed (`inkToOrderQty`), in `unitCode`. */
  quantity: Schema.Number,
  /** The supplier's price on file; null when none, and without `costs.view`. */
  price: Schema.NullOr(Schema.Number),
}) {}

/** The inks to order from one supplier (null: inks with no supplier on file). */
export class InkOrderProposal extends Schema.Class<InkOrderProposal>("InkOrderProposal")({
  supplierCode: Schema.NullOr(Schema.String),
  supplierName: Schema.NullOr(Schema.String),
  lines: Schema.Array(InkOrderLine),
}) {}

/**
 * One ink PO to `supplierCode`. An ink with no supplier on file takes this one,
 * so it is ordered from them next time too.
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
  ).pipe(Schema.check(Schema.isMinLength(1))),
  dueOn: Schema.optionalKey(IsoDate),
  notes: Schema.optionalKey(Schema.String),
});
export type RaiseInkOrderInput = typeof RaiseInkOrderInput.Type;

/**
 * A count of an ink on the shelf. `quantity` replaces on hand; `was` is the on hand the screen
 * showed when it was typed, so a count is refused if stock moved in the meantime.
 */
export const CountInkInput = Schema.Struct({
  partId: RowId,
  /** What is there, in the ink's unit. */
  quantity: NonNegative.check(atMost("quantity")),
  was: NonNegative,
  note: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
});
export type CountInkInput = typeof CountInkInput.Type;

export class InkRpcs extends RpcGroup.make(
  /** Every ink with its stock, what open jobs need and the plates that print with it. */
  Rpc.make("listInks", { payload: ListInksQuery, success: Schema.Array(Ink) }),
  /** Adds an ink (a new stocked part) or changes one. */
  Rpc.make("upsertInk", {
    payload: UpsertInkInput,
    success: Ink,
    error: Schema.Union([NotFound, AlreadyExists, UnknownReference, ValidationFailed]),
  }),
  /** A plate set's colours and the ink each prints with. */
  Rpc.make("listPlateInks", {
    payload: { toolingId: RowId },
    success: PlateInks,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
  /** Links (or unlinks) a plate set's colours to inks. */
  Rpc.make("setPlateInks", {
    payload: SetPlateInksInput,
    success: PlateInks,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
  /** The inks a job prints with and where each is; `asOf` (default today) dates late POs. */
  Rpc.make("jobInks", {
    payload: { woNo: Schema.Int, asOf: Schema.optionalKey(IsoDate) },
    success: JobInks,
    error: NotFound,
  }),
  /**
   * Ink to order: inks short for open jobs, and stock ink below its minimum, by supplier, each
   * with the quantity proposed.
   */
  Rpc.make("inkToOrder", { success: Schema.Array(InkOrderProposal) }),
  /**
   * Raises one sundry PO to a supplier for the inks given, at the price on file unless a price
   * is typed. Receiving it puts the ink in stock.
   */
  Rpc.make("raiseInkOrder", {
    payload: RaiseInkOrderInput,
    success: PurchaseOrder,
    error: Schema.Union([
      NeedsConfirming,
      NotFound,
      UnknownReference,
      InvalidState,
      ValidationFailed,
    ]),
  }),
  /**
   * Records a count of an ink: on hand becomes `quantity`, as stock adjustments (old and new
   * amounts in the reason, with who and when), and the count is kept as the ink's last count.
   * Past job costs are not touched.
   */
  Rpc.make("countInk", {
    payload: CountInkInput,
    success: Ink,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
).middleware(Authentication) {}
