import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  InsufficientStock,
  InvalidState,
  IsoDate,
  NotFound,
  Positive,
  PositiveInt,
  RowId,
  UnknownReference,
  ValidationFailed,
} from "./Common.ts";
import { BookingPalletInput, WorksOrderStatus } from "./Production.ts";
import { SpecNo, SpecStatus } from "./Spec.ts";

/**
 * Kits (go-live questionnaire S6): a product sold as one item and made of several
 * components, such as a box with its partitions and pads, or several boxes packed together.
 *
 * A kit is a spec whose version lists component specs, each with a quantity per kit. Ordering
 * the kit raises the order line's job, the **kit job** (gathering the components and any hand
 * assembly on the kit's route), and a **component job** for each component still to make,
 * each produced on its own. Free component stock can be used instead of making new: it is
 * allocated to the kit job when the kit is ordered. `assembleKits` issues the components to
 * the kit job, books the assembly as a crew step (kits done and crew size, not hours per
 * operator), and puts the kits into stock, so the kit line is despatched and invoiced as one
 * item. A kit costs its components plus the assembly labour on its route.
 * See docs/orderline-departures.md ("Kits").
 */

/** Quantity of a component in one kit (3 decimals: one pad per two kits is 0.5). */
export const QtyPerKit = Positive;

// ---------------------------------------------------------------------------------------
// The kit on its spec

/** One component of a kit spec version, as entered on the spec. */
export class SpecComponent extends Schema.Class<SpecComponent>("SpecComponent")({
  seq: PositiveInt,
  specNo: SpecNo,
  /** The component's latest version: what an order makes or takes from stock. */
  versionNo: PositiveInt,
  status: SpecStatus,
  customerRef: Schema.String,
  description: Schema.String,
  qtyPerKit: QtyPerKit,
  notes: Schema.String,
  /** Free stock of the latest version now. */
  freeStockQty: Schema.Number,
}) {}

/**
 * What one kit costs at a kit quantity: its components (each at its own spec's costing for
 * the quantity the kits need) plus the assembly labour on the kit's route (set-up and run
 * time x crew x the work centre's labour rate, spread over the quantity).
 */
export class KitCostBreak extends Schema.Class<KitCostBreak>("KitCostBreak")({
  /** Kits. */
  quantity: PositiveInt,
  componentsEach: Schema.Number,
  labourEach: Schema.Number,
  totalEach: Schema.Number,
  /** Components with no costing on file, counted as 0. */
  uncostedSpecNos: Schema.Array(SpecNo),
}) {}

/** A kit that uses a spec as one of its components. */
export class KitUse extends Schema.Class<KitUse>("KitUse")({
  specNo: SpecNo,
  versionNo: PositiveInt,
  description: Schema.String,
  qtyPerKit: QtyPerKit,
}) {}

export class SpecKit extends Schema.Class<SpecKit>("SpecKit")({
  specNo: SpecNo,
  versionNo: PositiveInt,
  /** Empty when the spec is not a kit. */
  components: Schema.Array(SpecComponent),
  /** One per kit quantity break (or a default set); empty when not a kit. */
  costs: Schema.Array(KitCostBreak),
  /** Kits (their latest versions) that use this spec as a component. */
  usedIn: Schema.Array(KitUse),
}) {}

export const SpecComponentInput = Schema.Struct({
  componentSpecNo: SpecNo,
  qtyPerKit: QtyPerKit,
  notes: Schema.optionalKey(Schema.String),
});
export type SpecComponentInput = typeof SpecComponentInput.Type;

// ---------------------------------------------------------------------------------------
// Kit jobs

/** A job making one component for a kit. */
export class KitComponentJob extends Schema.Class<KitComponentJob>("KitComponentJob")({
  woNo: Schema.Int,
  status: WorksOrderStatus,
  quantity: Schema.Number,
  bookedToStockQty: Schema.Number,
  dueOn: IsoDate,
}) {}

export class KitComponentProgress extends Schema.Class<KitComponentProgress>(
  "KitComponentProgress",
)({
  seq: PositiveInt,
  partId: RowId,
  partNo: Schema.String,
  specNo: Schema.NullOr(SpecNo),
  description: Schema.String,
  qtyPerKit: QtyPerKit,
  /** Kits on the job x quantity per kit. */
  requiredQty: Schema.Number,
  /** Issued to the kit job in kits assembled so far (net of returns). */
  usedQty: Schema.Number,
  /** On pallets held for the kit: allocated to the kit job or made by its component jobs. */
  onHandQty: Schema.Number,
  /** Still to come off the component's open jobs. */
  toMakeQty: Schema.Number,
  /** Required less used, on hand and to make; more stock or another job is needed. */
  shortQty: Schema.Number,
  jobs: Schema.Array(KitComponentJob),
}) {}

export class KitProgress extends Schema.Class<KitProgress>("KitProgress")({
  /** The kit job. */
  woNo: Schema.Int,
  status: WorksOrderStatus,
  salesOrderLineId: Schema.NullOr(RowId),
  orderNo: Schema.NullOr(Schema.Int),
  lineNo: Schema.NullOr(Schema.Int),
  partNo: Schema.String,
  specNo: Schema.NullOr(SpecNo),
  description: Schema.String,
  /** Kits on the job. */
  quantity: Schema.Number,
  /** Kits assembled into stock. */
  assembledQty: Schema.Number,
  /** Kits that can be assembled now from the components on hand. */
  readyQty: Schema.Number,
  /** Steps on the kit's route (hand assembly); 0 when the kit is only packed together. */
  assemblySteps: Schema.Int,
  /** Standard assembly labour per kit, from the route. */
  labourEach: Schema.Number,
  components: Schema.Array(KitComponentProgress),
}) {}

export const AssembleKitsInput = Schema.Struct({
  /** The kit job. */
  woNo: PositiveInt,
  /** Kits assembled. */
  quantity: Positive,
  /**
   * People on the assembly crew. A crew booking names its crew size where other bookings name
   * their operator. Labour is costed from the route, not timed.
   */
  crewSize: PositiveInt,
  /** How the kits are palletised (sum = quantity). Default one pallet. */
  pallets: Schema.optionalKey(Schema.Array(BookingPalletInput)),
  assembledAt: Schema.optionalKey(Schema.Date),
  notes: Schema.optionalKey(Schema.String),
  /** A retried request with the same key does nothing more. */
  idempotencyKey: Schema.optionalKey(Schema.NonEmptyString),
});
export type AssembleKitsInput = typeof AssembleKitsInput.Type;

// ---------------------------------------------------------------------------------------
// The group

const SpecRef = {
  specNo: SpecNo,
  /** Defaults to the latest version. */
  versionNo: Schema.optionalKey(PositiveInt),
};

export class KitRpcs extends RpcGroup.make(
  /** A spec's kit: its components and kit costing, and the kits it is a component of. */
  Rpc.make("getSpecKit", {
    payload: SpecRef,
    success: SpecKit,
    error: NotFound,
  }),
  /**
   * Replaces a spec version's components, in order. Like every design change, only on the
   * latest version while it is pending or unapproved and never ordered. A component is
   * another current spec, not the kit itself and not a kit (kits do not nest). An empty list
   * makes the spec an ordinary product again.
   */
  Rpc.make("setSpecComponents", {
    payload: {
      ...SpecRef,
      components: Schema.Array(SpecComponentInput).pipe(Schema.check(Schema.isMaxLength(20))),
    },
    success: SpecKit,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * The kit a job belongs to: the job itself when it is a kit job, its kit job when it makes
   * a component; null for any other job.
   */
  Rpc.make("getKitProgress", {
    payload: { woNo: PositiveInt },
    success: Schema.NullOr(KitProgress),
    error: NotFound,
  }),
  /** The kits on a sales order, by line. */
  Rpc.make("listOrderKits", {
    payload: { orderNo: PositiveInt },
    success: Schema.Array(KitProgress),
  }),
  /**
   * Books kits assembled: issues each component (quantity per kit x kits) to the kit job from
   * the pallets held for it, books the kits against each assembly step on its route as a
   * crew, and puts the kits into stock on pallets allocated to the kit job, at the
   * components' cost plus the standard assembly labour. Refused when a component is short.
   */
  Rpc.make("assembleKits", {
    payload: AssembleKitsInput,
    success: KitProgress,
    error: Schema.Union([
      NotFound,
      InvalidState,
      ValidationFailed,
      UnknownReference,
      InsufficientStock,
    ]),
  }),
).middleware(Authentication) {}
