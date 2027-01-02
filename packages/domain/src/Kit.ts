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
import { ItemNo } from "./ItemNumber.ts";
import { BookingPalletInput, WorksOrderStatus } from "./Production.ts";
import { PurchaseOrderLineStatus } from "./Purchasing.ts";
import { SpecStatus } from "./Spec.ts";

/**
 * Kits (go-live questionnaire S6): a product sold as one item and made of several
 * components, such as a box with its partitions and pads, or several boxes packed together.
 *
 * A kit is a spec whose version lists its components, each with a quantity per kit: other
 * specs, or bought-in parts. Ordering the kit raises the order line's job, the **kit job**
 * (gathering the components and any hand assembly on the kit's route), and a **component job**
 * for each component still to make, each produced on its own. A bought-in component gets no
 * job: what stock does not cover is proposed to the buyer as a purchase order line for the kit
 * job (`listKitPartProposals`). Free component stock can be used instead of making or buying
 * new: it is allocated to the kit job when the kit is ordered. `assembleKits` issues the
 * components to the kit job, books the assembly as a crew step (kits done, the crew lead and
 * the crew size, not hours per operator), and puts the kits into stock, so the kit line is
 * despatched and invoiced as one item. A kit costs its components plus the assembly labour on
 * its route.
 * See docs/departures.md ("Kits").
 */

/** Quantity of a component in one kit (3 decimals: one pad per two kits is 0.5). */
export const QtyPerKit = Positive;

// ---------------------------------------------------------------------------------------
// The kit on its spec

/**
 * One component of a kit spec version, as entered on the spec: another spec (`specNo`), or a
 * bought-in part (`partId`, with no spec).
 */
export class SpecComponent extends Schema.Class<SpecComponent>("SpecComponent")({
  seq: PositiveInt,
  /** Null for a bought-in part. */
  specNo: Schema.NullOr(ItemNo),
  /** The component's latest version: what an order makes or takes from stock. */
  versionNo: Schema.NullOr(PositiveInt),
  status: Schema.NullOr(SpecStatus),
  /** The bought-in part; null for a spec. */
  partId: Schema.NullOr(RowId),
  /** The bought-in part's number, or the spec's part number (spec.version). */
  partNo: Schema.String,
  /** Bought from a supplier rather than made: a bought-in part, or a bought-in spec. */
  boughtIn: Schema.Boolean,
  /** The bought-in part's usual supplier; null when none is set. */
  supplierCode: Schema.NullOr(AccountCode),
  supplierName: Schema.NullOr(Schema.String),
  /** What one bought-in part costs; null when not entered, and for a spec. */
  unitCost: Schema.NullOr(Schema.Number),
  /**
   * A bought-in part's buying terms, as rl-erp's kit template has them: the fewest the
   * supplier sells (0 for no minimum), the overs bought on top of what the kits need (%), and
   * a one-time set-up charge per order (null without `costs.view`). The kit's cost at each
   * quantity break buys max(moq, ⌈need × (1 + overs)⌉) parts at the unit cost, plus the
   * set-up. All 0 for a spec.
   */
  moq: NonNegative,
  oversPct: NonNegative,
  setupCost: Schema.NullOr(Schema.Number),
  customerRef: Schema.String,
  description: Schema.String,
  qtyPerKit: QtyPerKit,
  notes: Schema.String,
  /** Free stock of the latest version, or of the part, now. */
  freeStockQty: Schema.Number,
}) {}

/**
 * What one kit costs at a kit quantity: its components (each at its own spec's costing for
 * the quantity the kits need, or the bought-in part's unit cost) plus the assembly labour on the kit's route (set-up and run
 * time x crew x the work centre's labour rate, spread over the quantity).
 */
export class KitCostBreak extends Schema.Class<KitCostBreak>("KitCostBreak")({
  /** Kits. */
  quantity: PositiveInt,
  componentsEach: Schema.Number,
  labourEach: Schema.Number,
  totalEach: Schema.Number,
  /** Components with no costing on file, counted as 0. */
  uncostedSpecNos: Schema.Array(ItemNo),
  /** Bought-in parts with no unit cost and no set-up, counted as 0. */
  uncostedPartNos: Schema.Array(Schema.String),
}) {}

/** A kit that uses a spec as one of its components. */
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
  /** One per kit quantity break (or a default set); empty when not a kit. */
  costs: Schema.Array(KitCostBreak),
  /** Machines our own steps are on with no labour rate in Setup, so `costs` counts them as 0. */
  unratedMachines: Schema.Array(Schema.String),
  /** Kits (their latest versions) that use this spec as a component. */
  usedIn: Schema.Array(KitUse),
}) {}

export const SpecComponentInput = Schema.Union([
  Schema.Struct({
    componentSpecNo: ItemNo,
    qtyPerKit: QtyPerKit.check(atMost("quantity")),
    notes: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    /** A bought-in part (a part of kind `other` on the Stock screen). */
    componentPartId: RowId,
    qtyPerKit: QtyPerKit.check(atMost("quantity")),
    notes: Schema.optionalKey(Schema.String),
    /** Who it usually comes from; the buyer can choose another when ordering. */
    supplierCode: Schema.optionalKey(AccountCode),
    /** What one costs, for the kit's cost and as the PO line's price. */
    unitCost: Schema.optionalKey(NonNegative.check(atMost("price"))),
    /** The fewest the supplier sells; default 0 (no minimum). */
    moq: Schema.optionalKey(NonNegative.check(atMost("quantity"))),
    /** Overs bought on top of what the kits need, %; default 0. */
    oversPct: Schema.optionalKey(NonNegative.check(atMost("percent"))),
    /** A one-time set-up charge per order, spread over the kits; default 0. */
    setupCost: Schema.optionalKey(NonNegative.check(atMost("amount"))),
  }),
]);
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

/** A purchase order line for a kit's bought-in component. */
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
  /** Kits on the job x quantity per kit. */
  requiredQty: Schema.Number,
  /** Issued to the kit job in kits assembled so far (net of returns). */
  usedQty: Schema.Number,
  /** On pallets held for the kit: allocated to the kit job or made by its component jobs. */
  onHandQty: Schema.Number,
  /** Still to come off the component's open jobs. */
  toMakeQty: Schema.Number,
  /** Bought from a supplier: what stock does not cover needs a purchase order, not a job. */
  boughtIn: Schema.Boolean,
  /** Still to come in on purchase orders for the kit job. */
  onOrderQty: Schema.Number,
  /**
   * Required less used, on hand, to make and on order. For a bought-in component, the quantity
   * to order; for others, more stock or another job is needed. 0 once the kit job is closed.
   */
  shortQty: Schema.Number,
  jobs: Schema.Array(KitComponentJob),
  purchases: Schema.Array(KitComponentPurchase),
}) {}

export class KitProgress extends Schema.Class<KitProgress>("KitProgress")({
  /** The kit job. */
  woNo: Schema.Int,
  status: WorksOrderStatus,
  salesOrderLineId: Schema.NullOr(RowId),
  orderNo: Schema.NullOr(Schema.Int),
  /** The line's customer PO, or the order's; empty with neither. */
  customerPo: Schema.String,
  lineNo: Schema.NullOr(Schema.Int),
  partNo: Schema.String,
  specNo: Schema.NullOr(ItemNo),
  description: Schema.String,
  /** Kits on the job. */
  quantity: Schema.Number,
  /** Kits on a full pallet, from the kit's spec; 0 when it gives none. */
  palletQty: Schema.Number,
  /** The pallet the spec packs the kits on, if it names one. */
  palletTypeCode: Schema.NullOr(Code),
  /** Kits assembled into stock. */
  assembledQty: Schema.Number,
  /** Kits that can be assembled now from the components on hand. */
  readyQty: Schema.Number,
  /** Steps on the kit's route (hand assembly); 0 when the kit is only packed together. */
  assemblySteps: Schema.Int,
  /** Standard assembly labour per kit, from the route. Null for staff without `costs.view`. */
  labourEach: Schema.NullOr(Schema.Number),
  /** Machines our own steps are on with no labour rate in Setup, so `labourEach` counts them as 0. */
  unratedMachines: Schema.Array(Schema.String),
  /** False when the order said to make (or buy) every component new. */
  useComponentStock: Schema.Boolean,
  components: Schema.Array(KitComponentProgress),
}) {}

export const AssembleKitsInput = Schema.Struct({
  /** The kit job. */
  woNo: PositiveInt,
  /** Kits assembled. */
  quantity: PieceCount.check(Schema.isGreaterThan(0)),
  /** The operator leading the crew: every booking names its operator (questionnaire P5). */
  crewLeadCode: Code,
  /**
   * People on the assembly crew, the lead included. People join and leave it, so their time is
   * not booked (P10): labour is costed from the route.
   */
  crewSize: PositiveInt.check(atMost("few")),
  /**
   * What goes on each pallet (sum = quantity), as staff entered it: by default full pallets of
   * the spec's pallet quantity and a part pallet for the rest. Default one pallet.
   */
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
  specNo: ItemNo,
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
   * another current spec, not the kit itself and not a kit (kits do not nest), or an active
   * bought-in part. An empty list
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
   * crew under its lead, and puts the kits into stock on pallets allocated to the kit job, at the
   * components' cost plus the standard assembly labour. Refused when a component is short. Once
   * the kits assembled reach the job's quantity, its steps and the job are complete and
   * components left over are free stock.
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
