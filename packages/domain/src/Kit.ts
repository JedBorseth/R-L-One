import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  AccountCode,
  atMost,
  Code,
  InsufficientStock,
  InvalidState,
  IsoDate,
  NonNegative,
  NotFound,
  PieceCount,
  Positive,
  PositiveInt,
  RowId,
  UnknownReference,
  ValidationFailed,
} from "./Common.ts";
import { ItemNo, SpecRef } from "./ItemNumber.ts";
import { BookingPalletInput, WorksOrderStatus } from "./Production.ts";
import { PurchaseOrderLineStatus } from "./Purchasing.ts";
import { SpecStatus } from "./Spec.ts";

/**
 * A product sold as one item and made of several components (go-live questionnaire S6): a spec
 * whose version lists them, each with a quantity per kit: other specs, or bought-in parts. Ordering
 * the kit raises the order line's job, the **kit job** (gathering the components and any hand
 * assembly on the kit's route), and a **component job** for each component still to make. A
 * bought-in component gets no job: what stock does not cover is proposed to the buyer as a purchase
 * order line for the kit job (`listKitPartProposals`). Free component stock can be used instead: it
 * is allocated to the kit job when the kit is ordered. See docs/departures.md ("Kits").
 */

/** In one kit, to 3 decimals: one pad per two kits is 0.5. */
export const QtyPerKit = Positive;

/** Another spec (`specNo`), or a bought-in part (`partId`, with no spec). */
export class SpecComponent extends Schema.Class<SpecComponent>("SpecComponent")({
  seq: PositiveInt,
  specNo: Schema.NullOr(ItemNo),
  /** The latest: what an order makes or takes from stock. */
  versionNo: Schema.NullOr(PositiveInt),
  status: Schema.NullOr(SpecStatus),
  partId: Schema.NullOr(RowId),
  /** The bought-in part's number, or the spec's (spec.version). */
  partNo: Schema.String,
  /** A bought-in part, or a bought-in spec. */
  boughtIn: Schema.Boolean,
  /** The bought-in part's usual supplier. */
  supplierCode: Schema.NullOr(AccountCode),
  supplierName: Schema.NullOr(Schema.String),
  /** Of a bought-in part; null when not entered, and for a spec. */
  unitCost: Schema.NullOr(Schema.Number),
  /**
   * A bought-in part's buying terms: the fewest the supplier sells (0 for no minimum), the overs
   * bought on top of what the kits need (%), and a one-time set-up charge per order (null without
   * `costs.view`). The kit's cost at each quantity break buys max(moq, ⌈need × (1 + overs)⌉) parts
   * at the unit cost, plus the set-up. All 0 for a spec.
   */
  moq: NonNegative,
  oversPct: NonNegative,
  setupCost: Schema.NullOr(Schema.Number),
  customerRef: Schema.String,
  description: Schema.String,
  qtyPerKit: QtyPerKit,
  notes: Schema.String,
  /** Of the latest version, or of the part. */
  freeStockQty: Schema.Number,
}) {}

/**
 * Its components (each at its own spec's costing for the quantity the kits need, or the bought-in
 * part's unit cost) plus the assembly labour on the kit's route (set-up and run time × crew × the
 * work centre's labour rate, spread over the quantity).
 */
export class KitCostBreak extends Schema.Class<KitCostBreak>("KitCostBreak")({
  /** Kits. */
  quantity: PositiveInt,
  componentsEach: Schema.Number,
  labourEach: Schema.Number,
  totalEach: Schema.Number,
  /** With no costing on file, counted as 0. */
  uncostedSpecNos: Schema.Array(ItemNo),
  /** With no unit cost and no set-up, counted as 0. */
  uncostedPartNos: Schema.Array(Schema.String),
}) {}

export class KitUse extends Schema.Class<KitUse>("KitUse")({
  specNo: ItemNo,
  versionNo: PositiveInt,
  description: Schema.String,
  qtyPerKit: QtyPerKit,
}) {}

export class SpecKit extends Schema.Class<SpecKit>("SpecKit")({
  specNo: ItemNo,
  versionNo: PositiveInt,
  /** Empty when the spec is not a kit. */
  components: Schema.Array(SpecComponent),
  /** One per kit quantity break (or a default set). */
  costs: Schema.Array(KitCostBreak),
  /** Machines our own steps are on with no labour rate in Setup, so `costs` counts them as 0. */
  unratedMachines: Schema.Array(Schema.String),
  /** The latest versions of kits that have this spec as a component. */
  usedIn: Schema.Array(KitUse),
}) {}

export const SpecComponentInput = Schema.Union([
  Schema.Struct({
    componentSpecNo: ItemNo,
    qtyPerKit: QtyPerKit.check(atMost("quantity")),
    notes: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    /** A part of kind `other` on the Stock screen. */
    componentPartId: RowId,
    qtyPerKit: QtyPerKit.check(atMost("quantity")),
    notes: Schema.optionalKey(Schema.String),
    /** Usually; the buyer can choose another when ordering. */
    supplierCode: Schema.optionalKey(AccountCode),
    /** For the kit's cost and as the PO line's price. */
    unitCost: Schema.optionalKey(NonNegative.check(atMost("price"))),
    /** The fewest the supplier sells; default 0 (no minimum). */
    moq: Schema.optionalKey(NonNegative.check(atMost("quantity"))),
    /** On top of what the kits need, %; default 0. */
    oversPct: Schema.optionalKey(NonNegative.check(atMost("percent"))),
    /** One-time per order, spread over the kits; default 0. */
    setupCost: Schema.optionalKey(NonNegative.check(atMost("amount"))),
  }),
]);
export type SpecComponentInput = typeof SpecComponentInput.Type;

export class KitComponentJob extends Schema.Class<KitComponentJob>("KitComponentJob")({
  woNo: Schema.Int,
  status: WorksOrderStatus,
  quantity: Schema.Number,
  bookedToStockQty: Schema.Number,
  dueOn: IsoDate,
}) {}

/** For a kit's bought-in component. */
export class KitComponentPurchase extends Schema.Class<KitComponentPurchase>(
  "KitComponentPurchase",
)({
  poNo: Schema.Int,
  lineNo: Schema.Int,
  supplierCode: AccountCode,
  status: PurchaseOrderLineStatus,
  quantity: Schema.Number,
  receivedQty: Schema.Number,
  dueOn: Schema.NullOr(IsoDate),
}) {}

export class KitComponentProgress extends Schema.Class<KitComponentProgress>(
  "KitComponentProgress",
)({
  seq: PositiveInt,
  partId: RowId,
  partNo: Schema.String,
  specNo: Schema.NullOr(ItemNo),
  description: Schema.String,
  qtyPerKit: QtyPerKit,
  /** Kits on the job × quantity per kit. */
  requiredQty: Schema.Number,
  /** In kits assembled so far, net of returns. */
  usedQty: Schema.Number,
  /** Allocated to the kit job or made by its component jobs. */
  onHandQty: Schema.Number,
  /** Still to come off the component's open jobs. */
  toMakeQty: Schema.Number,
  /** What stock does not cover needs a purchase order, not a job. */
  boughtIn: Schema.Boolean,
  /** For the kit job. */
  onOrderQty: Schema.Number,
  /** Required less used, on hand, to make and on order. 0 once the kit job is closed. */
  shortQty: Schema.Number,
  jobs: Schema.Array(KitComponentJob),
  purchases: Schema.Array(KitComponentPurchase),
}) {}

export class KitProgress extends Schema.Class<KitProgress>("KitProgress")({
  woNo: Schema.Int,
  status: WorksOrderStatus,
  salesOrderLineId: Schema.NullOr(RowId),
  orderNo: Schema.NullOr(Schema.Int),
  /** The line's, or the order's; empty with neither. */
  customerPo: Schema.String,
  lineNo: Schema.NullOr(Schema.Int),
  partNo: Schema.String,
  specNo: Schema.NullOr(ItemNo),
  description: Schema.String,
  /** Kits. */
  quantity: Schema.Number,
  /** Of kits, from the kit's spec; 0 when it gives none. */
  palletQty: Schema.Number,
  palletTypeCode: Schema.NullOr(Code),
  assembledQty: Schema.Number,
  /** From the components on hand. */
  readyQty: Schema.Number,
  /** 0 when the kit is only packed together. */
  assemblySteps: Schema.Int,
  /** Per kit, from the route. Null for staff without `costs.view`. */
  labourEach: Schema.NullOr(Schema.Number),
  /** Machines our own steps are on with no labour rate in Setup, so `labourEach` counts them as 0. */
  unratedMachines: Schema.Array(Schema.String),
  /** False when the order said to make (or buy) every component new. */
  useComponentStock: Schema.Boolean,
  components: Schema.Array(KitComponentProgress),
}) {}

export const AssembleKitsInput = Schema.Struct({
  woNo: PositiveInt,
  quantity: PieceCount.check(Schema.isGreaterThan(0)),
  /** Every booking names its operator (questionnaire P5). */
  crewLeadCode: Code,
  /**
   * The lead included. People join and leave the crew, so their time is not booked (P10): labour is
   * costed from the route.
   */
  crewSize: PositiveInt.check(atMost("few")),
  /** Their sum is `quantity`. Default one pallet. */
  pallets: Schema.optionalKey(Schema.Array(BookingPalletInput)),
  assembledAt: Schema.optionalKey(Schema.Date),
  notes: Schema.optionalKey(Schema.String),
  /** A retry with the same key does nothing more. */
  idempotencyKey: Schema.optionalKey(Schema.NonEmptyString),
});
export type AssembleKitsInput = typeof AssembleKitsInput.Type;

export class KitRpcs extends RpcGroup.make(
  /** With the kits the spec is a component of. */
  Rpc.make("getSpecKit", {
    payload: SpecRef,
    success: SpecKit,
    error: NotFound,
  }),
  /**
   * In order. Only on the latest version while it is pending or unapproved and never ordered. A
   * component is another current spec, not the kit itself and not a kit (kits do not nest), or an
   * active bought-in part. An empty list makes the spec an ordinary product again.
   */
  Rpc.make("setSpecComponents", {
    payload: {
      ...SpecRef,
      components: Schema.Array(SpecComponentInput).check(Schema.isMaxLength(20)),
    },
    success: SpecKit,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /** For a kit job or a job that makes a kit's component; null for any other. */
  Rpc.make("getKitProgress", {
    payload: { woNo: PositiveInt },
    success: Schema.NullOr(KitProgress),
    error: NotFound,
  }),
  /** By line. */
  Rpc.make("listOrderKits", {
    payload: { orderNo: PositiveInt },
    success: Schema.Array(KitProgress),
  }),
  /**
   * Issues each component (quantity per kit × kits) to the kit job from the pallets held for it,
   * books the kits against each assembly step on its route as a crew under its lead, and puts the
   * kits into stock on pallets allocated to the kit job, at the components' cost plus the standard
   * assembly labour. Refused when a component is short. Once the kits assembled reach the job's
   * quantity, its steps and the job are complete and components left over are free stock.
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
