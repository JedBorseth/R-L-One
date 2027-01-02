import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { AckChange } from "./AcknowledgementChanges.ts";
import { Authentication, Forbidden } from "./Auth.ts";
import {
  AccountCode,
  atMost,
  Code,
  FlagIds,
  FollowFilters,
  InvalidState,
  IsoDate,
  ListPage,
  ListSort,
  limited,
  NonNegative,
  NotFound,
  Opened,
  PageRequest,
  Paging,
  Positive,
  PositiveInt,
  PrintedAddress,
  RowId,
  StaffEmail,
  UnknownReference,
  ValidationFailed,
  within,
} from "./Common.ts";
import { DeliveryOutcome, NotOnTimeWhy } from "./Delivery.ts";
import { ItemNo } from "./ItemNumber.ts";
import { orderStages, salesOrderStatuses } from "./literals.ts";
import { OrderDateMove, OrderDateReason } from "./OrderDates.ts";
import { PalletPrice } from "./PalletCharge.ts";
import { PriceHold, PriceHoldReason } from "./PriceHold.ts";
import { NeedsConfirming } from "./Surprising.ts";

/** A payment received before the order shipped. QuickBooks keeps the money. */
export const OrderPayment = Schema.Struct({
  id: RowId,
  receivedOn: IsoDate,
  /** In the order's currency. Null without `prices.view`. */
  amount: Schema.NullOr(Schema.Number),
  /** The order may ship though less was paid than asked: `note` says why. */
  releases: Schema.Boolean,
  reference: Schema.String,
  note: Schema.String,
  recordedAt: Schema.Date,
  recordedBy: Schema.NullOr(Schema.String),
});
export type OrderPayment = typeof OrderPayment.Type;

/** An order its customer pays for before it ships (docs/sales.md, "Prepayment"). */
export const OrderPrepayment = Schema.Struct({
  /** The customer is on pro forma and prepays this order (`Customer.prepayOrders`). */
  required: Schema.Boolean,
  /** Less is paid than asked and nobody let it ship anyway: no BOL can be made. */
  due: Schema.Boolean,
  /**
   * Asked for before it ships, tax included, in the order's currency: unpaid-for deposit invoices
   * and goods billed ahead less their credits, or the whole order when nothing is billed yet. Null
   * without `prices.view`, as `paid` is.
   */
  asked: Schema.NullOr(Schema.Number),
  paid: Schema.NullOr(Schema.Number),
  payments: Schema.Array(OrderPayment),
});

export const RecordOrderPaymentPayload = Schema.Struct({
  orderNo: PositiveInt,
  /** Not in the future. */
  receivedOn: IsoDate,
  /** In the order's currency. 0 lets the order ship without a payment, so it needs a `note`. */
  amount: NonNegative.check(atMost("amount")),
  /** Let the order ship though it is not all paid: needs a `note` saying why. */
  shipAnyway: Schema.optionalKey(Schema.Boolean),
  reference: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(100))),
  note: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
});
export type RecordOrderPaymentPayload = typeof RecordOrderPaymentPayload.Type;

/** `OrderStage` of Summary.ts, which can't be imported here without a cycle. */
const OrderStage = Schema.Literals(orderStages);

/**
 * Canadian dollars per one unit of the order's (or invoice's) currency, the US$ selling divisor on
 * the day it was entered. Null in Canadian dollars, and on orders from before a rate was kept
 * (docs/sales.md, "Orders in US dollars").
 */
export const ExchangeRate = Schema.NullOr(Positive);

/**
 * `works_only` makes without invoicing, `sales_only` sells existing stock, `bought_in` is bought
 * from a supplier, `stock` is a stock line.
 */
export const SalesOrderType = Schema.Literals([
  "sales_and_works",
  "works_only",
  "sales_only",
  "bought_in",
  "stock",
]);
export type SalesOrderType = typeof SalesOrderType.Type;

export const SalesOrderEntryType = Schema.Literals(["sales_and_works", "works_only", "sales_only"]);
export type SalesOrderEntryType = typeof SalesOrderEntryType.Type;

export const SalesOrderStatus = Schema.Literals(salesOrderStatuses);
export type SalesOrderStatus = typeof SalesOrderStatus.Type;

/**
 * `changed`: it was sent and the order changed since (PO, address, instructions, lines or charges),
 * so it should go again (docs/quote-to-invoice-gaps.md 2.6).
 */
export const AcknowledgementState = Schema.Literals(["not_sent", "sent", "changed"]);
export type AcknowledgementState = typeof AcknowledgementState.Type;

/**
 * The spec's quantity break (a first order), the customer's price bands (a repeat) or keyed by
 * hand. Null on lines entered before this was recorded.
 */
export const PriceSource = Schema.Literals(["break", "band", "manual"]);
export type PriceSource = typeof PriceSource.Type;

/**
 * The line's value is below its quantity break's minimum order value: enter it again with
 * `acceptBelowMinimum` to take it anyway.
 */
export class BelowMinimumOrderValue extends Schema.TaggedError<BelowMinimumOrderValue>()(
  "BelowMinimumOrderValue",
  {
    breakQuantity: Schema.Number,
    minOrderValue: Schema.Number,
    lineValue: Schema.Number,
    message: Schema.String,
  },
) {}

/**
 * `exactQty`: a despatch may not ship over the quantity by the over/under %. `disposablePallets`:
 * the goods go on one-way pallets. `vOnFlats`: the print is V on flats. `rush`: wanted before
 * others. They print on the job sheet, and all but `vOnFlats` on the acknowledgement.
 */
export const OrderLineFlags = {
  exactQty: Schema.Boolean,
  disposablePallets: Schema.Boolean,
  vOnFlats: Schema.Boolean,
  rush: Schema.optionalKey(Schema.Boolean),
};

export const OrderLineFlagsInput = {
  exactQty: Schema.optionalKey(Schema.Boolean),
  disposablePallets: Schema.optionalKey(Schema.Boolean),
  vOnFlats: Schema.optionalKey(Schema.Boolean),
  rush: Schema.optionalKey(Schema.Boolean),
};

/**
 * The job being cancelled has board still to come: call again with `boardPo`. A line with
 * `printedOn` is on a printed, locked PO: it is kept, not cancelled.
 */
export class BoardOnOrder extends Schema.TaggedError<BoardOnOrder>()("BoardOnOrder", {
  worksOrderNo: Schema.Int,
  lines: Schema.Array(
    Schema.Struct({
      poNo: Schema.Int,
      lineNo: Schema.Int,
      quantity: Schema.Number,
      receivedQty: Schema.Number,
      printedOn: Schema.NullOr(IsoDate),
    }),
  ),
  message: Schema.String,
}) {}

/**
 * `cancel` cancels the job's board PO lines nothing has been received on (needs `purchasing.edit`),
 * `keep` leaves them to come in as free stock. Either way a line part received or on a locked PO is
 * unlinked from the job, and board already received for it is freed.
 */
export const CancelLineBoardPo = Schema.Literals(["cancel", "keep"]);
export type CancelLineBoardPo = typeof CancelLineBoardPo.Type;

/**
 * For an item bought in on a back-to-back PO: cancels its PO lines too (needs `purchasing.edit`).
 * Without it, or once one is received or locked, the order line is not cancelled.
 */
export const CancelLineBoughtInPo = Schema.Literal("cancel");
export type CancelLineBoughtInPo = typeof CancelLineBoughtInPo.Type;

/**
 * Finished stock the job has already made (`OrderLineAmendmentPreview.jobMadeQty`): `waste` writes
 * it off, `stock` keeps it as free stock. Needed whenever there is any.
 */
export const CancelLineMadeStock = Schema.Literals(["waste", "stock"]);
export type CancelLineMadeStock = typeof CancelLineMadeStock.Type;

/**
 * A PO line for an order line's bought-in item, or for its job's board. Amending or cancelling the
 * order line can change or cancel it too.
 */
export class LinkedPurchaseLine extends Schema.Class<LinkedPurchaseLine>("LinkedPurchaseLine")({
  id: RowId,
  poNo: Schema.Int,
  lineNo: Schema.Int,
  kind: Schema.Literals(["bought_in", "board"]),
  supplierName: Schema.String,
  quantity: Schema.Number,
  receivedQty: Schema.Number,
  unitCode: Schema.String,
  printedOn: Schema.NullOr(IsoDate),
  /** Why it can't follow the order line (goods received, or its PO is locked); null when it can. */
  locked: Schema.NullOr(Schema.String),
  /**
   * What the previewed quantity makes it: the order's for a bought-in line, scaled with the job's
   * for board. Null when it is locked or nothing works it out (`note` says why).
   */
  proposedQuantity: Schema.NullOr(Schema.Number),
  note: Schema.String,
}) {}

export const PurchaseLineChange = Schema.Struct({
  id: RowId,
  quantity: Positive.check(atMost("quantity")),
});
export type PurchaseLineChange = typeof PurchaseLineChange.Type;

/**
 * The trip an order line is planned on before it ships; `dispatched` once its truck has left. A
 * trip marked done gives its lines back, so it never shows here (docs/transport.md).
 */
export const OrderLineTrip = Schema.Struct({
  tripNo: RowId,
  tripDate: IsoDate,
  status: Schema.Literals(["planned", "dispatched"]),
});
export type OrderLineTrip = typeof OrderLineTrip.Type;

/** A line's own ship-to. All null, and the name "", for the account's own address. */
export const LineShipTo = Schema.Struct({
  deliveryAddressId: Schema.NullOr(RowId),
  number: Schema.NullOr(Schema.Int),
  name: Schema.String,
});
export type LineShipTo = typeof LineShipTo.Type;

export class SalesOrderLine extends Schema.Class<SalesOrderLine>("SalesOrderLine")({
  id: RowId,
  orderNo: Schema.Int,
  lineNo: Schema.Int,
  customerCode: AccountCode,
  customerName: Schema.String,
  partId: RowId,
  partNo: Schema.String,
  /** Null for non-finished parts. */
  specNo: Schema.NullOr(ItemNo),
  versionNo: Schema.NullOr(Schema.Int),
  flagIds: Schema.optionalKey(FlagIds),
  description: Schema.String,
  /** What the customer calls the item, printed as "Your ref"; empty when not set. */
  customerRef: Schema.String,
  orderType: SalesOrderType,
  quantity: Schema.Number,
  /** The line's price and value are in it. */
  currencyCode: Code,
  exchangeRate: ExchangeRate,
  /**
   * Per `priceUnitCode` (EAC = each, THO = per thousand, LOT = the line); null without
   * `prices.view`.
   */
  price: Schema.NullOr(Schema.Number),
  priceUnitCode: Code,
  /** Per each, from the spec's quantity breaks; null without `costs.view`. */
  costPrice: Schema.NullOr(Schema.Number),
  /** Null without `prices.view`. */
  lineValue: Schema.NullOr(Schema.Number),
  /** Of what is left to ship; 0 once the line is closed. Null without `prices.view`. */
  outstandingValue: Schema.NullOr(Schema.Number),
  dueOn: IsoDate,
  /**
   * The earliest call-off not fully shipped, else `dueOn`. An open line is late once it has passed.
   */
  nextDueOn: IsoDate,
  /** Set on an open line due later than we first promised (docs/sales.md, "Moved dates"). */
  dateMove: Schema.optionalKey(Schema.NullOr(OrderDateMove)),
  planOn: Schema.NullOr(IsoDate),
  orderDate: IsoDate,
  customerPo: Schema.String,
  deliveryRef: Schema.String,
  /** The line's own ship-to; null when it goes where its order goes. */
  shipTo: Schema.NullOr(LineShipTo),
  /** Two letters: anywhere but Canada is cross-border. */
  shipToCountry: Schema.String,
  despatchedQty: Schema.Number,
  /**
   * Billed ahead of despatch and not shipped yet: the despatch that ships it does not bill it again
   * (docs/departures.md).
   */
  billedAheadQty: Schema.Number,
  outstandingQty: Schema.Number,
  status: SalesOrderStatus,
  worksOrderNo: Schema.NullOr(Schema.Int),
  /** The trip an open line with something left to ship is planned on. */
  plannedTrip: Schema.NullOr(OrderLineTrip),
  priceSource: Schema.NullOr(PriceSource),
  priceIncreaseId: Schema.NullOr(RowId),
  priceIncreaseName: Schema.NullOr(Schema.String),
  /** What a roll-back puts back. */
  preIncreasePrice: Schema.NullOr(Schema.Number),
  /** Set when the line was put back to its price before a customer increase, as an exception. */
  rolledBackAt: Schema.NullOr(Schema.Date),
  rolledBackBy: Schema.NullOr(Schema.String),
  rollbackReason: Schema.String,
  rolledBackIncreaseName: Schema.NullOr(Schema.String),
  rolledBackFrom: Schema.NullOr(Schema.Number),
  /** The break's minimum when the line is below it and someone accepted that. */
  belowMinOrderValue: Schema.NullOr(Schema.Number),
  belowMinAcceptedBy: Schema.NullOr(Schema.String),
  /**
   * CAD: the item's when the line was entered, or as changed since. 0 for free, null for no pallet
   * charge and without `prices.view`. An estimate: each despatch bills its own pallets.
   */
  palletPrice: PalletPrice,
  palletQty: Schema.NullOr(Schema.Int),
  ...OrderLineFlags,
  createdAt: Schema.Date,
}) {}

export class SalesOrderCharge extends Schema.Class<SalesOrderCharge>("SalesOrderCharge")({
  id: RowId,
  description: Schema.String,
  /** Null without `prices.view`. */
  value: Schema.NullOr(Schema.Number),
  /** A `charge_type` code, whose income account its invoice line goes to; null when only typed. */
  chargeType: Schema.NullOr(Schema.String),
  /** With every despatch (pallets) rather than once (tooling). */
  recurring: Schema.Boolean,
  invoiced: Schema.Boolean,
}) {}

export class SalesOrderSummary extends Schema.Class<SalesOrderSummary>("SalesOrderSummary")({
  orderNo: Schema.Int,
  customerCode: AccountCode,
  customerName: Schema.String,
  orderDate: IsoDate,
  customerPo: Schema.String,
  status: SalesOrderStatus,
  /** The order's values are in it. */
  currencyCode: Code,
  /** C$ for 1 of the order's currency when it was entered; null in Canadian dollars. */
  exchangeRate: Schema.NullOr(Schema.Number),
  lineCount: Schema.Int,
  /** Of the lines not cancelled. */
  orderValue: Schema.NullOr(Schema.Number),
  /** Value still to despatch on open lines; null without `prices.view`, as `orderValue` is. */
  outstandingValue: Schema.NullOr(Schema.Number),
  /** Earliest `nextDueOn` of an open line. */
  nextDueOn: Schema.NullOr(IsoDate),
  createdAt: Schema.Date,
  acknowledgement: AcknowledgementState,
  /** The customer's sales rep. */
  repCode: Schema.NullOr(Code),
  /** How far an open order has got in production (`OrdersByStage`); null once it is closed. */
  stage: Schema.NullOr(OrderStage),
  /** Open lines at a price typed by hand. */
  typedPriceLines: Schema.Int,
  /** On hold for a price dispute (`PriceHold`): its invoices can't be issued. */
  priceHeld: Schema.Boolean,
  /** Waiting for its customer's payment before it can ship (`OrderPrepayment.due`). */
  prepaymentDue: Schema.Boolean,
  partPaid: Schema.Boolean,
  /** A line not cancelled ships outside Canada (`isCrossBorder`). */
  crossBorder: Schema.Boolean,
  /** Complete, and a load did not all arrive (`SalesOrder.undelivered`). */
  undelivered: Schema.Boolean,
  /** Complete, with a line closed before all of it shipped. */
  closedShort: Schema.Boolean,
}) {}

/** An open line at a typed price, a price-dispute hold, or a payment to come before it ships. */
export const OrderPriceFlag = Schema.Literals(["typed", "held", "unpaid"]);
export type OrderPriceFlag = typeof OrderPriceFlag.Type;

/**
 * `reprice` takes the spec's break for exactly what the order takes of the item, else the
 * customer's price bands; `set` is a typed price. The customer's price list never changes.
 */
export const AmendPriceOption = Schema.Literals(["keep", "reprice", "set"]);
export type AmendPriceOption = typeof AmendPriceOption.Type;

export const RepriceSource = Schema.Literals(["spec_break", "customer_price"]);

/**
 * What amending a kit line does to a component (docs/departures.md, "Kits"): its `job` is resized
 * (to 0: cancelled) or re-dated; a `new_job` is raised for the extra when none is left to enlarge;
 * `stock` held for the kit changes; or how much of a bought-in part is still `to_order`.
 */
export const KitComponentChangeKind = Schema.Literals(["job", "new_job", "stock", "to_order"]);
export type KitComponentChangeKind = typeof KitComponentChangeKind.Type;

export class KitComponentChange extends Schema.Class<KitComponentChange>("KitComponentChange")({
  kind: KitComponentChangeKind,
  partNo: Schema.String,
  description: Schema.String,
  /** Null for stock and parts to order, and for a job not raised yet. */
  worksOrderNo: Schema.NullOr(Schema.Int),
  quantityFrom: Schema.Number,
  quantityTo: Schema.Number,
  /** Both null when the job does not move. */
  dueFrom: Schema.NullOr(IsoDate),
  dueTo: Schema.NullOr(IsoDate),
}) {}

export class SalesOrderLineAmendment extends Schema.Class<SalesOrderLineAmendment>(
  "SalesOrderLineAmendment",
)({
  id: RowId,
  lineId: RowId,
  lineNo: Schema.Int,
  amendedAt: Schema.Date,
  /** Null for changes made by an import. */
  amendedBy: Schema.NullOr(Schema.String),
  oldQuantity: Schema.Number,
  newQuantity: Schema.Number,
  oldDueOn: IsoDate,
  newDueOn: IsoDate,
  /** Prices need `prices.view` and cost prices `costs.view`; null without them. */
  oldPrice: Schema.NullOr(Schema.Number),
  newPrice: Schema.NullOr(Schema.Number),
  priceUnitCode: Code,
  priceOption: AmendPriceOption,
  oldCostPrice: Schema.NullOr(Schema.Number),
  newCostPrice: Schema.NullOr(Schema.Number),
  worksOrderNo: Schema.NullOr(Schema.Int),
  /** Both null when the job quantity did not change. */
  jobQuantityFrom: Schema.NullOr(Schema.Number),
  jobQuantityTo: Schema.NullOr(Schema.Number),
  /** Both null when it did not move. */
  jobDueFrom: Schema.NullOr(IsoDate),
  jobDueTo: Schema.NullOr(IsoDate),
  kitChanges: Schema.Array(KitComponentChange),
  note: Schema.String,
}) {}

/**
 * Another open line for the same item: a price break is set by all the order's lines for it
 * together (docs/departures.md). A typed, rolled-back or lot price stays, as does one whose new
 * item's price awaits approval, so those are never listed.
 */
export class OtherLinePrice extends Schema.Class<OtherLinePrice>("OtherLinePrice")({
  lineId: RowId,
  lineNo: Schema.Int,
  quantity: Schema.Number,
  priceUnitCode: Code,
  /** Null without `prices.view`, as is `newPrice`. */
  price: Schema.NullOr(Schema.Number),
  newPrice: Schema.NullOr(Schema.Number),
}) {}

/** What amending a line to a new quantity or due date would do, before staff choose. */
export class OrderLineAmendmentPreview extends Schema.Class<OrderLineAmendmentPreview>(
  "OrderLineAmendmentPreview",
)({
  lineId: RowId,
  quantity: Schema.Number,
  dueOn: IsoDate,
  /** Null without `prices.view`, as are `repricedPrice` and its source. */
  price: Schema.NullOr(Schema.Number),
  priceUnitCode: Code,
  /** Null when nothing prices it (see `repriceNote`). */
  repricedPrice: Schema.NullOr(Schema.Number),
  repriceSource: Schema.NullOr(RepriceSource),
  repriceNote: Schema.String,
  /**
   * Of the break `orderQuantity` falls in, when it has one. Leaving the line below it needs
   * `acceptBelowMinimum`. Null without `prices.view`.
   */
  minimum: Schema.NullOr(
    Schema.Struct({ breakQuantity: Schema.Number, minOrderValue: Schema.Number }),
  ),
  /** Of the item on all the order's lines, this one included: what the break goes by. */
  orderQuantity: Schema.Number,
  /** The lines `repriceOtherLines` would re-price. */
  otherLines: Schema.Array(OtherLinePrice),
  /** 1 each, 1000 per thousand, 0 a lot. */
  priceUnitPer: Schema.Number,
  costPrice: Schema.NullOr(Schema.Number),
  /** Per each at the new quantity. Both costs are null without `costs.view`. */
  newCostPrice: Schema.NullOr(Schema.Number),
  worksOrderNo: Schema.NullOr(Schema.Int),
  jobStatus: Schema.NullOr(Schema.String),
  jobQuantity: Schema.NullOr(Schema.Number),
  jobDueOn: Schema.NullOr(IsoDate),
  /**
   * It is open with no bookings, receipts or material issued, and no started component job of a kit
   * would make more than the kits need.
   */
  jobQuantityCanFollow: Schema.Boolean,
  /** It is open or in progress. */
  jobDueCanFollow: Schema.Boolean,
  /** Why the job cannot follow, or what to check if it does (a board PO raised for it). */
  jobNotes: Schema.Array(Schema.String),
  /**
   * The job's steps still planned after the new due date, and who is told; null when there are none
   * or the due date stays.
   */
  jobPlannedLate: Schema.NullOr(Schema.String),
  /**
   * Something was booked, issued or received on it: cancelling the line completes the job as it
   * stands.
   */
  jobStarted: Schema.Boolean,
  /** Finished stock the job made that is still on its pallets (`CancelLineMadeStock`). */
  jobMadeQty: Schema.Number,
  kitChanges: Schema.Array(KitComponentChange),
  purchaseLines: Schema.Array(LinkedPurchaseLine),
  /**
   * A new due date leaves the line on it unless `removeFromTrip` is set, which only a `planned`
   * trip allows.
   */
  plannedTrip: Schema.NullOr(OrderLineTrip),
}) {}

/**
 * `changed` needs `prices.edit`; without it the line keeps its price, the new one
 * `awaiting_approval`.
 */
export const ItemChangePrice = Schema.Literals(["kept", "changed", "awaiting_approval"]);
export type ItemChangePrice = typeof ItemChangePrice.Type;

export class OrderLineItemChanged extends Schema.Class<OrderLineItemChanged>(
  "OrderLineItemChanged",
)({
  line: SalesOrderLine,
  jobFollowed: Schema.Boolean,
  /** What to check after: a job sheet to reprint, steps replaced, board chosen for the old item. */
  notes: Schema.Array(Schema.String),
  price: ItemChangePrice,
}) {}

/** What `changeOrderLineItem` would do. */
export class OrderLineItemChangePreview extends Schema.Class<OrderLineItemChangePreview>(
  "OrderLineItemChangePreview",
)({
  fromPartNo: Schema.String,
  toPartNo: Schema.String,
  /** Why it would be refused, with what to do instead; null when it can be made. */
  refusal: Schema.NullOr(Schema.String),
  jobFollows: Schema.Boolean,
  /** As on `OrderLineItemChanged`. */
  notes: Schema.Array(Schema.String),
  priceUnitCode: Code,
  price: Schema.NullOr(Schema.Number),
  /**
   * As order entry would price the new item; null when nothing does. Both prices are null without
   * `prices.view`.
   */
  newPrice: Schema.NullOr(Schema.Number),
  /** Where the new price comes from, or why there is none. */
  newPriceNote: Schema.String,
  /** In the order's currency; null for no pallet charge, and without `prices.view`. */
  palletPrice: PalletPrice,
  newPalletPrice: PalletPrice,
  /** The price, or the price per pallet, differs: "Use new price" is offered, and takes both. */
  priceDiffers: Schema.Boolean,
  /** Each; null without `costs.view`. */
  costPrice: Schema.NullOr(Schema.Number),
  newCostPrice: Schema.NullOr(Schema.Number),
}) {}

/**
 * A price awaiting approval: a new item's, asked for by someone without `prices.edit`, or one typed
 * below the price on file (`cut`). The line keeps its own until `decideOrderLinePriceChange`.
 */
export class OrderLinePriceChange extends Schema.Class<OrderLinePriceChange>(
  "OrderLinePriceChange",
)({
  id: RowId,
  lineId: RowId,
  lineNo: Schema.Int,
  fromPartNo: Schema.String,
  toPartNo: Schema.String,
  priceUnitCode: Code,
  kind: Schema.Literals(["item", "cut"]),
  /** Null without `prices.view`. For a cut, `oldPrice` is the one on file. */
  oldPrice: Schema.NullOr(Schema.Number),
  newPrice: Schema.NullOr(Schema.Number),
  /** Empty for a new item's price. */
  reason: Schema.String,
  /** Why a cut needs approval: its margin; empty without `margins.view`. */
  approvalWhy: Schema.String,
  /** Approving takes the new one too. */
  oldPalletPrice: PalletPrice,
  newPalletPrice: PalletPrice,
  requestedAt: Schema.Date,
  requestedBy: Schema.NullOr(Schema.String),
}) {}

/**
 * The last price typed on a line below the one on file, once taken or refused (docs/sales.md, "A
 * price below the quoted one"); one still waiting is an `OrderLinePriceChange`.
 */
export class OrderLinePriceCut extends Schema.Class<OrderLinePriceCut>("OrderLinePriceCut")({
  id: RowId,
  lineId: RowId,
  lineNo: Schema.Int,
  partNo: Schema.String,
  priceUnitCode: Code,
  /** The price on file, and the one typed; null without `prices.view`. */
  fromPrice: Schema.NullOr(Schema.Number),
  price: Schema.NullOr(Schema.Number),
  reason: Schema.String,
  /** `applied`: nobody had to approve it. */
  status: Schema.Literals(["applied", "approved", "rejected"]),
  at: Schema.Date,
  by: Schema.NullOr(Schema.String),
  decidedBy: Schema.NullOr(Schema.String),
}) {}

/**
 * An open line, or its job, on an older version of its item than the latest approved or live one.
 */
export class OutdatedOrderLine extends Schema.Class<OutdatedOrderLine>("OutdatedOrderLine")({
  lineId: RowId,
  orderNo: Schema.Int,
  lineNo: Schema.Int,
  customerCode: AccountCode,
  customerName: Schema.String,
  partNo: Schema.String,
  specNo: ItemNo,
  versionNo: Schema.Int,
  /** Canadian dollars per one unit of the currency; null in Canadian dollars. */
  currencyCode: Code,
  exchangeRate: Schema.NullOr(Schema.Number),
  latestVersionNo: Schema.Int,
  latestPartNo: Schema.String,
  outstandingQty: Schema.Number,
  dueOn: IsoDate,
  woNo: Schema.NullOr(Schema.Int),
  /**
   * Why it stays on its version (part shipped, job started, bought in); null when it can be
   * switched.
   */
  lockedReason: Schema.NullOr(Schema.String),
}) {}

export const OrderQuote = Schema.Struct({ quoteNo: Schema.Int, reference: Schema.String });

/** A BOL line whose goods did not all arrive. */
export const OrderUndelivered = Schema.Struct({
  despatchNo: Schema.Int,
  salesOrderLineId: RowId,
  /** `short`, `refused` or `not_delivered`. */
  outcome: DeliveryOutcome,
  shipped: Schema.Number,
  /** Null for a load that came short with nobody counting. */
  missing: Schema.NullOr(Schema.Number),
  /** For a load refused or not delivered; null for one short. */
  why: Schema.optionalKey(Schema.NullOr(NotOnTimeWhy)),
});
export type OrderUndelivered = typeof OrderUndelivered.Type;

/**
 * Tooling a cancelled order was to bill that nobody is billed for now, though other orders were
 * taken without it on the strength of that.
 */
export class OrderUnbilledTooling extends Schema.Class<OrderUnbilledTooling>(
  "OrderUnbilledTooling",
)({
  specNo: Schema.String,
  /** Names: "Cutting die". */
  charges: Schema.Array(Schema.String),
  /** The open and shipped orders that could carry the charge. */
  orderNos: Schema.Array(Schema.Int),
}) {}

export class SalesOrder extends Schema.Class<SalesOrder>("SalesOrder")({
  orderNo: Schema.Int,
  customerCode: AccountCode,
  customerName: Schema.String,
  /** A cash account; shown, not acted on. */
  customerCashAccount: Schema.Boolean,
  /** An invoice without a PO needs a reason to issue. */
  customerPoRequired: Schema.Boolean,
  orderDate: IsoDate,
  customerPo: Schema.String,
  deliveryAddressId: Schema.NullOr(RowId),
  specialInstructions: Schema.String,
  /** Who placed the order. Null, and "", without `contacts.view`. */
  contactId: Schema.NullOr(RowId),
  contactName: Schema.String,
  /** The quotes its lines were priced on, oldest first. */
  quotes: Schema.Array(OrderQuote),
  status: SalesOrderStatus,
  /** Its customer's when it was entered, never changed after. */
  currencyCode: Code,
  exchangeRate: ExchangeRate,
  createdAt: Schema.Date,
  updatedAt: Schema.Date,
  /** When the acknowledgement was last marked sent; null if never. */
  ackSentAt: Schema.NullOr(Schema.Date),
  /** Their name, else email. */
  ackSentBy: Schema.NullOr(Schema.String),
  /** False when never sent. */
  ackChangedSinceSent: Schema.Boolean,
  lines: Schema.Array(SalesOrderLine),
  charges: Schema.Array(SalesOrderCharge),
  amendments: Schema.Array(SalesOrderLineAmendment),
  /** Awaiting approval, oldest first. */
  priceChanges: Schema.Array(OrderLinePriceChange),
  priceCuts: Schema.Array(OrderLinePriceCut),
  unbilledTooling: Schema.Array(OrderUnbilledTooling),
  /** A price dispute; null when it is not on hold. */
  priceHold: Schema.NullOr(PriceHold),
  /** Null when the order needs none and has none. */
  prepayment: Schema.NullOr(OrderPrepayment),
  /** Invoices for this order not issued yet, lowest number first. */
  pendingInvoiceNos: Schema.Array(Schema.Int),
  /**
   * Shipped and not received, until a return, a credit or a decision deals with it. A complete
   * order can still owe this.
   */
  undelivered: Schema.Array(OrderUndelivered),
}) {}

/** Pieces that shipped and did not arrive, as far as anyone counted. */
export const undeliveredQty = (lines: ReadonlyArray<OrderUndelivered>): number =>
  lines.reduce((sum, l) => sum + (l.missing ?? 0), 0);

/** Another order of the customer with the same PO. */
export const OrderWithPo = Schema.Struct({
  orderNo: Schema.Int,
  orderDate: IsoDate,
  status: SalesOrderStatus,
});

export class SalesOrderLineCreated extends Schema.Class<SalesOrderLineCreated>(
  "SalesOrderLineCreated",
)({
  order: SalesOrder,
  line: SalesOrderLine,
}) {}

/** A call-off of a line, as the acknowledgement prints it. */
export const AcknowledgementCallOff = Schema.Struct({
  seq: PositiveInt,
  dueOn: IsoDate,
  quantity: Schema.Number,
  /** The customer's release reference; "" when none. */
  reference: Schema.String,
});

export class AcknowledgementLine extends Schema.Class<AcknowledgementLine>("AcknowledgementLine")({
  lineNo: Schema.Int,
  partNo: Schema.String,
  description: Schema.String,
  /** The customer's own reference for the part. */
  customerRef: Schema.String,
  /** The line's PO when it differs from the order's. */
  customerPo: Schema.String,
  /** The engine's title and board, when the part came from a quote. */
  quoteDescription: Schema.String,
  quantity: Schema.Number,
  /** Null without `prices.view`, as are `lineValue` and the total. */
  price: Schema.NullOr(Schema.Number),
  priceUnitCode: Code,
  /** "each", "per 1,000", "lot". */
  priceUnitText: Schema.String,
  lineValue: Schema.NullOr(Schema.Number),
  /** For the pallet estimate (`SalesOrderLine`). */
  palletPrice: PalletPrice,
  palletQty: Schema.NullOr(Schema.Int),
  orderType: SalesOrderType,
  dueOn: IsoDate,
  deliveryRef: Schema.String,
  /** Null when the line goes where the order goes. */
  shipTo: Schema.NullOr(PrintedAddress),
  /** In date order. */
  callOffs: Schema.Array(AcknowledgementCallOff),
  /** Ships no more than ordered, whatever the over/under tolerance. */
  exactQty: Schema.Boolean,
  disposablePallets: Schema.Boolean,
  rush: Schema.optionalKey(Schema.Boolean),
}) {}

/** A spec document marked "remind on acknowledgement": staff send it with the acknowledgement. */
export const AcknowledgementSpecDocument = Schema.Struct({
  /** The lines whose spec carries it. */
  lineNos: Schema.Array(Schema.Int),
  reference: Schema.String,
  /** A web address or file share; "" when only the reference is known. */
  url: Schema.String,
  notes: Schema.String,
});

/** Everything the order acknowledgement prints. */
export class OrderAcknowledgement extends Schema.Class<OrderAcknowledgement>(
  "OrderAcknowledgement",
)({
  orderNo: Schema.Int,
  orderDate: IsoDate,
  status: SalesOrderStatus,
  customerCode: AccountCode,
  customerName: Schema.String,
  invoiceAddress: PrintedAddress,
  /** Null means the account address. */
  deliveryAddress: Schema.NullOr(PrintedAddress),
  /** Empty when the customer has not sent one yet. */
  customerPo: Schema.String,
  /** "" when not recorded or without `contacts.view`. */
  orderedBy: Schema.String,
  /** As numbered (CPP0001), oldest first. */
  quoteNos: Schema.Array(Schema.String),
  /** The earliest due date; null with no lines, and on a cancelled order. */
  shipBy: Schema.NullOr(IsoDate),
  paymentTerms: Schema.String,
  currencyCode: Code,
  specialInstructions: Schema.String,
  /** The lines not cancelled; of a cancelled order, those that were. */
  lines: Schema.Array(AcknowledgementLine),
  documents: Schema.Array(AcknowledgementSpecDocument),
  charges: Schema.Array(SalesOrderCharge),
  /** Lines plus one-time charges, before tax and estimated pallets. 0 on a cancelled order. */
  total: Schema.NullOr(Schema.Number),
  /** Quantities may run this % over or under. */
  overUnderPct: Schema.Number,
  ackSentAt: Schema.NullOr(Schema.Date),
  ackSentBy: Schema.NullOr(Schema.String),
  /** False when never sent. */
  changedSinceSent: Schema.Boolean,
  /** 0 for the first the customer gets, 1 for the first one that corrects it. */
  revision: Schema.Int,
  changes: Schema.Array(AckChange),
}) {}

/** The filters `listSalesOrders` and `pageSalesOrders` share. */
const orderBookFilters = {
  customerCode: Schema.optionalKey(AccountCode),
  status: Schema.optionalKey(SalesOrderStatus),
  /** Order date range, inclusive. */
  fromDate: Schema.optionalKey(IsoDate),
  toDate: Schema.optionalKey(IsoDate),
  /** Only open orders whose acknowledgement was never sent, or changed since it was. */
  awaitingAcknowledgement: Schema.optionalKey(Schema.Boolean),
};

export const ListSalesOrdersInput = Schema.Struct({ ...orderBookFilters, ...Paging });
export type ListSalesOrdersInput = typeof ListSalesOrdersInput.Type;

export const salesOrderSorts = ["orderDate", "orderNo", "customer", "customerPo"] as const;

/** Newest first unless `sort` says otherwise. */
export const PageSalesOrdersInput = Schema.Struct({
  ...orderBookFilters,
  /** Only orders that count as taken: cancelled ones left out. */
  taken: Schema.optionalKey(Schema.Boolean),
  search: Schema.optionalKey(Schema.String),
  statuses: Schema.optionalKey(Schema.Array(SalesOrderStatus)),
  acknowledgements: Schema.optionalKey(Schema.Array(AcknowledgementState)),
  ...FollowFilters,
  /** "" stands for customers with no rep. */
  repCodes: Schema.optionalKey(Schema.Array(Schema.String)),
  /** With an open line due on or before this day, overdue ones included. */
  dueBy: Schema.optionalKey(IsoDate),
  stages: Schema.optionalKey(Schema.Array(OrderStage)),
  /** Any of these (`OrderPriceFlag`). */
  priceFlags: Schema.optionalKey(Schema.Array(OrderPriceFlag)),
  sort: Schema.optionalKey(ListSort(salesOrderSorts)),
  ...PageRequest,
});
export type PageSalesOrdersInput = typeof PageSalesOrdersInput.Type;

export const ListOrderLinesInput = Schema.Struct({
  customerCode: Schema.optionalKey(AccountCode),
  partId: Schema.optionalKey(RowId),
  specNo: Schema.optionalKey(ItemNo),
  status: Schema.optionalKey(SalesOrderStatus),
  outstandingOnly: Schema.optionalKey(Schema.Boolean),
  dueFrom: Schema.optionalKey(IsoDate),
  dueTo: Schema.optionalKey(IsoDate),
  orderedFrom: Schema.optionalKey(IsoDate),
  orderedTo: Schema.optionalKey(IsoDate),
  /** Lines at this customer increase, or rolled back from it. */
  priceIncreaseId: Schema.optionalKey(RowId),
  /**
   * Only lines of an order raised by converting a quote, and the first order line of an item made
   * from a quote converted without an order.
   */
  convertedQuotesOnly: Schema.optionalKey(Schema.Boolean),
  ...FollowFilters,
  ...Paging,
});
export type ListOrderLinesInput = typeof ListOrderLinesInput.Type;

/**
 * Why a typed price is below the one on file for the quantity. Needed then (`ValidationFailed`),
 * kept on the order, and sent to the people who approve quotes. Under the quotes' minimum margin
 * the line keeps the price on file until one approves (`OrderLinePriceChange`).
 */
export const PriceReason = Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200)));

/** What a new line takes of its item, and for how much. */
const newLinePricing = {
  quantity: PositiveInt.check(atMost("quantity")),
  /**
   * Defaults to the spec's break for exactly this quantity, then the customer's price bands, as
   * they stood on the order date (a price increase takes effect on its effective date).
   */
  price: Schema.optionalKey(NonNegative.check(atMost("price"))),
  priceReason: PriceReason,
  /** Take the line although its value is below the break's minimum order value. */
  acceptBelowMinimum: Schema.optionalKey(Schema.Boolean),
};

/**
 * A kit: allocate free stock of each component before raising component jobs (or proposing
 * purchase orders) for the rest (default true). False makes every component new, on later
 * amendments of the line too.
 */
const useComponentStock = Schema.optionalKey(Schema.Boolean);

export const CreateOrderFromSpecInput = Schema.Struct({
  specNo: ItemNo,
  versionNo: Schema.optionalKey(PositiveInt),
  /**
   * The spec's customer, or for a stock item any customer but the house account: needed for one on
   * a new order. With `orderNo` it is the order's customer.
   */
  customerCode: Schema.optionalKey(AccountCode),
  /** Add to this open order of the ordering customer; omit for a new order. */
  orderNo: Schema.optionalKey(PositiveInt),
  ...newLinePricing,
  /**
   * Defaults to the spec version's price unit. A `price` per area, weight or pallet is saved as one
   * per 1,000 pieces; refused when the item's size, weight or pallet quantity is not on file.
   */
  priceUnitCode: Schema.optionalKey(Code),
  /** Defaults to sales_and_works; bought-in specs always become `bought_in`. */
  orderType: Schema.optionalKey(SalesOrderEntryType),
  dueOn: IsoDate,
  /** Defaults to the due date unless sales only. */
  planOn: Schema.optionalKey(IsoDate),
  /** New orders only; defaults to today. */
  orderDate: Schema.optionalKey(IsoDate),
  /** New orders only: the customer's contact who placed it. */
  contactId: Schema.optionalKey(Schema.NullOr(RowId)),
  customerPo: Schema.optionalKey(Schema.String),
  deliveryRef: Schema.optionalKey(Schema.String),
  /** New orders only; defaults to the spec's delivery address. */
  deliveryAddressId: Schema.optionalKey(RowId),
  ...OrderLineFlagsInput,
  specialInstructions: Schema.optionalKey(Schema.String),
  /** Defaults to the spec version's description. */
  description: Schema.optionalKey(Schema.String),
  useComponentStock,
});
export type CreateOrderFromSpecInput = typeof CreateOrderFromSpecInput.Type;

export const AddOrderLineInput = Schema.Struct({
  orderNo: PositiveInt,
  /** Of the order's customer, or a stock item. */
  partId: RowId,
  ...newLinePricing,
  dueOn: IsoDate,
  planOn: Schema.optionalKey(IsoDate),
  customerPo: Schema.optionalKey(Schema.String),
  deliveryRef: Schema.optionalKey(Schema.String),
  description: Schema.optionalKey(Schema.String),
  /** With the spec version's route. Default false: sell from stock. */
  createWorksOrder: Schema.optionalKey(Schema.Boolean),
  ...OrderLineFlagsInput,
  useComponentStock,
});
export type AddOrderLineInput = typeof AddOrderLineInput.Type;

export const UpdateSalesOrderInput = Schema.Struct({
  orderNo: PositiveInt,
  /** Decides the prices the order takes around an increase. Refused once any of it has shipped. */
  orderDate: Schema.optionalKey(IsoDate),
  /**
   * With a new `orderDate`, put the open lines on the prices on file at that date; typed,
   * rolled-back and awaiting prices stay. Refused once an invoice bills the order.
   */
  repriceLines: Schema.optionalKey(Schema.Boolean),
  customerPo: Schema.optionalKey(Schema.String),
  /**
   * With `customerPo`, put it on the order's invoices not issued yet too, wherever they have no PO
   * or the order's old one.
   */
  updatePendingInvoices: Schema.optionalKey(Schema.Boolean),
  deliveryAddressId: Schema.optionalKey(Schema.NullOr(RowId)),
  specialInstructions: Schema.optionalKey(Schema.String),
  /** Null clears it. */
  contactId: Schema.optionalKey(Schema.NullOr(RowId)),
  ...Opened,
});
export type UpdateSalesOrderInput = typeof UpdateSalesOrderInput.Type;

/**
 * Re-price the order's other open lines for the same item (`OtherLinePrice`), whose break the
 * change moves. Otherwise they keep their prices.
 */
export const RepriceOtherLines = Schema.optionalKey(Schema.Boolean);

/** What to do with what is on order, or was made, for the lines being cancelled. */
const CancelChoices = {
  boardPo: Schema.optionalKey(CancelLineBoardPo),
  boughtInPo: Schema.optionalKey(CancelLineBoughtInPo),
  madeStock: Schema.optionalKey(CancelLineMadeStock),
};

/** Closes a part shipped line with the rest never to ship. Its quantity stays what was ordered. */
export const CloseOrderLineShortInput = Schema.Struct({
  lineId: RowId,
  boardPo: Schema.optionalKey(CancelLineBoardPo),
  madeStock: Schema.optionalKey(CancelLineMadeStock),
});
export type CloseOrderLineShortInput = typeof CloseOrderLineShortInput.Type;

export const CancelSalesOrderInput = Schema.Struct({ orderNo: PositiveInt, ...CancelChoices });
export type CancelSalesOrderInput = typeof CancelSalesOrderInput.Type;

export const ChangeOrderCustomerInput = Schema.Struct({
  orderNo: PositiveInt,
  customerCode: AccountCode,
  /** Null or left out for the new customer's account address. */
  deliveryAddressId: Schema.optionalKey(Schema.NullOr(RowId)),
});
export type ChangeOrderCustomerInput = typeof ChangeOrderCustomerInput.Type;

export const ListOrdersWithPoInput = Schema.Struct({
  customerCode: AccountCode,
  customerPo: Schema.NonEmptyString,
  /** The order being looked at. */
  exceptOrderNo: Schema.optionalKey(PositiveInt),
});
export type ListOrdersWithPoInput = typeof ListOrdersWithPoInput.Type;

export const UpdateOrderLineInput = Schema.Struct({
  lineId: RowId,
  ...Opened,
  /** Not below the despatched quantity. Like `dueOn`, it flows to an unstarted works order. */
  quantity: Schema.optionalKey(PositiveInt.check(atMost("quantity"))),
  /**
   * Keyed by hand; never changes the customer's price bands or the spec's breaks. Marks the line as
   * typed unless it is a price on file.
   */
  price: Schema.optionalKey(NonNegative.check(atMost("price"))),
  priceReason: PriceReason,
  dueOn: Schema.optionalKey(IsoDate),
  planOn: Schema.optionalKey(Schema.NullOr(IsoDate)),
  customerPo: Schema.optionalKey(Schema.String),
  deliveryRef: Schema.optionalKey(Schema.String),
  /**
   * Null for the account's own. The order's own address puts the line back to following its order.
   * The price stays.
   */
  deliveryAddressId: Schema.optionalKey(Schema.NullOr(RowId)),
  description: Schema.optionalKey(Schema.String),
  /** Take the line although it is below its minimum order value. */
  acceptBelowMinimum: Schema.optionalKey(Schema.Boolean),
  /** In the order's currency (needs `prices.edit`); despatches already invoiced keep theirs. */
  palletPrice: Schema.optionalKey(limited(PalletPrice, "price")),
  ...OrderLineFlagsInput,
});
export type UpdateOrderLineInput = typeof UpdateOrderLineInput.Type;

export const PreviewOrderLineItemChangeInput = Schema.Struct({
  lineId: RowId,
  specNo: ItemNo,
  /** Defaults to the item's latest version. */
  versionNo: Schema.optionalKey(PositiveInt),
});
export type PreviewOrderLineItemChangeInput = typeof PreviewOrderLineItemChangeInput.Type;

/**
 * Put an open order line on a newer version of its item, or another item of the order's
 * customer. It must be approved or live. The line keeps its quantity, price and dates.
 */
export const ChangeOrderLineItemInput = Schema.Struct({
  ...PreviewOrderLineItemChangeInput.fields,
  /**
   * Put the line on the new item's price rather than keep its own. Without `prices.edit` the
   * line keeps its price and the new one awaits approval (`OrderLinePriceChange`).
   */
  useNewPrice: Schema.optionalKey(Schema.Boolean),
});
export type ChangeOrderLineItemInput = typeof ChangeOrderLineItemInput.Type;

export const ListOutdatedOrderLinesInput = Schema.Struct({
  orderNo: Schema.optionalKey(PositiveInt),
  woNo: Schema.optionalKey(PositiveInt),
  specNo: Schema.optionalKey(ItemNo),
});
export type ListOutdatedOrderLinesInput = typeof ListOutdatedOrderLinesInput.Type;

export const DecideOrderLinePriceChangeInput = Schema.Struct({
  id: RowId,
  approve: Schema.Boolean,
});
export type DecideOrderLinePriceChangeInput = typeof DecideOrderLinePriceChangeInput.Type;

/**
 * Put open lines back to their price before the customer price increase they carry, as an exception
 * after it took effect.
 */
export const RollBackOrderLinePricesInput = Schema.Struct({
  lineIds: Schema.NonEmptyArray(RowId).check(Schema.isMaxLength(200)),
  reason: Schema.NonEmptyString,
});
export type RollBackOrderLinePricesInput = typeof RollBackOrderLinePricesInput.Type;

export const PreviewOrderLineAmendmentInput = Schema.Struct({
  lineId: RowId,
  quantity: Schema.optionalKey(PositiveInt.check(atMost("quantity"))),
  dueOn: Schema.optionalKey(IsoDate),
  /** The line is to be cancelled: `otherLines` are then the ones that would re-price. */
  cancel: Schema.optionalKey(Schema.Boolean),
});
export type PreviewOrderLineAmendmentInput = typeof PreviewOrderLineAmendmentInput.Type;

/** The cost price always follows the new quantity. Recorded on the line's history. */
export const AmendOrderLineInput = Schema.Struct({
  lineId: RowId,
  /** Not below the despatched quantity; down to it closes the line. */
  quantity: Schema.optionalKey(PositiveInt.check(atMost("quantity"))),
  dueOn: Schema.optionalKey(IsoDate),
  /**
   * Why a new due date moved. Unless the customer asked or the old date was a mistake, the date
   * first promised is kept for on-time shipping.
   */
  dueReason: Schema.optionalKey(OrderDateReason),
  /** The customer has been told of the new due date. */
  customerTold: Schema.optionalKey(Schema.Boolean),
  /**
   * The works order takes the new quantity (default true). Refused when it has bookings, receipts
   * or material issued, or a started component job of a kit would make more than the kits need.
   */
  adjustJobQuantity: Schema.optionalKey(Schema.Boolean),
  /**
   * The works order's due date, and a kit's component jobs', move with the line's (default true).
   */
  moveJobDue: Schema.optionalKey(Schema.Boolean),
  /**
   * With a new due date, take the line off the planned trip it is on (default false). A trip that
   * has left keeps its lines.
   */
  removeFromTrip: Schema.optionalKey(Schema.Boolean),
  /** Default `keep`. `set` needs `price`. */
  priceOption: Schema.optionalKey(AmendPriceOption),
  price: Schema.optionalKey(NonNegative.check(atMost("price"))),
  /** Defaults to true with `reprice`, else false. */
  repriceOtherLines: RepriceOtherLines,
  acceptBelowMinimum: Schema.optionalKey(Schema.Boolean),
  note: Schema.optionalKey(Schema.String),
  /**
   * PO lines bought for the line to change with it, in the same transaction; any other is left as
   * it is. Needs `purchasing.edit`; one with goods received or on a locked PO is refused. Left out,
   * a back-to-back line in the line's terms follows a new quantity while nothing is received and
   * its PO is not locked.
   */
  purchaseLines: Schema.optionalKey(Schema.Array(PurchaseLineChange)),
  /**
   * With the quantity down to what has shipped, close the line's job too, as cancelling a line
   * does: `madeStock` and `boardPo` are then needed as they are there. Default false. Ignored while
   * the line stays open.
   */
  closeJob: Schema.optionalKey(Schema.Boolean),
  boardPo: Schema.optionalKey(CancelLineBoardPo),
  madeStock: Schema.optionalKey(CancelLineMadeStock),
});
export type AmendOrderLineInput = typeof AmendOrderLineInput.Type;

export const SalesOrderChargeInput = Schema.Struct({
  /** What the customer reads. */
  description: Schema.NonEmptyString,
  /** An active `charge_type` code, whose income account it is invoiced to. */
  chargeType: Schema.optionalKey(Code),
  value: Schema.Number.check(within("amount")),
  recurring: Schema.optionalKey(Schema.Boolean),
});
export type SalesOrderChargeInput = typeof SalesOrderChargeInput.Type;

export const SetOrderChargesInput = Schema.Struct({
  orderNo: PositiveInt,
  /**
   * Replaces the charges not yet invoiced. An order with no open line left to despatch (other than
   * make-only lines) only keeps or drops the ones it has: a new or changed one is refused and goes
   * on a manual invoice.
   */
  charges: Schema.Array(SalesOrderChargeInput),
  /**
   * The ids of the charges not yet invoiced that the edit started from: refused if they changed in
   * the meantime, so a charge is never billed twice or lost.
   */
  basedOn: Schema.optionalKey(Schema.Array(RowId)),
});
export type SetOrderChargesInput = typeof SetOrderChargesInput.Type;

/** The most acknowledgements in one batch run. */
export const MAX_ACKNOWLEDGEMENT_BATCH = 100;

/**
 * Orders in a number and an order date range, lowest first, cancelled ones left out; any bound may
 * be left out but not all. `orderNos` names them instead, cancelled ones included. More than
 * `MAX_ACKNOWLEDGEMENT_BATCH` is refused (`ValidationFailed`).
 */
export const ListOrderAcknowledgementsInput = Schema.Struct({
  orderNos: Schema.optionalKey(Schema.Array(PositiveInt)),
  fromOrderNo: Schema.optionalKey(PositiveInt),
  toOrderNo: Schema.optionalKey(PositiveInt),
  fromDate: Schema.optionalKey(IsoDate),
  toDate: Schema.optionalKey(IsoDate),
  awaitingOnly: Schema.optionalKey(Schema.Boolean),
});
export type ListOrderAcknowledgementsInput = typeof ListOrderAcknowledgementsInput.Type;

const OrderWriteError = Schema.Union([
  NeedsConfirming,
  NotFound,
  InvalidState,
  ValidationFailed,
  UnknownReference,
  BelowMinimumOrderValue,
]);

const lineChangeErrors = [
  NeedsConfirming,
  Forbidden,
  NotFound,
  InvalidState,
  ValidationFailed,
  BelowMinimumOrderValue,
] as const;

export class SalesOrderRpcs extends RpcGroup.make(
  Rpc.make("listSalesOrders", {
    payload: ListSalesOrdersInput,
    success: Schema.Array(SalesOrderSummary),
  }),
  Rpc.make("pageSalesOrders", {
    payload: PageSalesOrdersInput,
    success: ListPage(SalesOrderSummary),
  }),
  Rpc.make("listOrderLines", {
    payload: ListOrderLinesInput,
    success: Schema.Array(SalesOrderLine),
  }),
  Rpc.make("pageOrderLines", {
    payload: { ...ListOrderLinesInput.fields, ...PageRequest },
    success: ListPage(SalesOrderLine),
  }),
  Rpc.make("getSalesOrder", {
    payload: { orderNo: PositiveInt },
    success: SalesOrder,
    error: NotFound,
  }),
  Rpc.make("createOrderFromSpec", {
    payload: CreateOrderFromSpecInput,
    success: SalesOrderLineCreated,
    error: OrderWriteError,
  }),
  Rpc.make("addOrderLine", {
    payload: AddOrderLineInput,
    success: SalesOrderLineCreated,
    error: OrderWriteError,
  }),
  Rpc.make("updateSalesOrder", {
    payload: UpdateSalesOrderInput,
    success: SalesOrder,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("updateOrderLine", {
    payload: UpdateOrderLineInput,
    success: SalesOrderLine,
    /**
     * `Forbidden` when a price per pallet is given without `prices.edit`, or a price while a new
     * item's price for the line awaits approval.
     */
    error: Schema.Union(lineChangeErrors),
  }),
  Rpc.make("previewOrderLineAmendment", {
    payload: PreviewOrderLineAmendmentInput,
    success: OrderLineAmendmentPreview,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("amendOrderLine", {
    payload: AmendOrderLineInput,
    success: SalesOrder,
    /**
     * `Forbidden` as on `updateOrderLine`. `BoardOnOrder` when `closeJob` finds board on order and
     * no `boardPo` says what to do with it.
     */
    error: Schema.Union([...lineChangeErrors, BoardOnOrder]),
  }),
  /**
   * What happens next about an order line due later than promised, and whose job it is. An empty
   * step with nobody's name takes them off.
   */
  Rpc.make("setLateOrderStep", {
    payload: {
      salesOrderLineId: RowId,
      nextStep: Schema.String.check(Schema.isMaxLength(200)),
      owner: Schema.NullOr(StaffEmail),
    },
    error: NotFound,
  }),
  /** Of the date a move left (`OrderDateMove.changeId`). */
  Rpc.make("recordCustomerTold", {
    payload: { changeId: RowId },
    success: Schema.Void,
    error: NotFound,
  }),
  /**
   * Cancels an open line that has shipped nothing. An unstarted job is cancelled with it; a started
   * one is completed as it stands, and `madeStock`, `boardPo` and `boughtInPo` are needed for what
   * it made or has on order. A `cancel` of a PO needs `purchasing.edit`. A running timer or outside
   * work on the job is refused.
   */
  Rpc.make("cancelOrderLine", {
    payload: { lineId: RowId, ...CancelChoices, repriceOtherLines: RepriceOtherLines },
    success: SalesOrderLine,
    error: Schema.Union([Forbidden, NotFound, InvalidState, ValidationFailed, BoardOnOrder]),
  }),
  /**
   * Closes an open line that has shipped in part, as ticking it short on its BOL does. Its job is
   * closed by the rules of `cancelOrderLine`. Refused with nothing shipped, or with call-offs still
   * to deliver.
   */
  Rpc.make("closeOrderLineShort", {
    payload: CloseOrderLineShortInput,
    success: SalesOrder,
    error: Schema.Union([Forbidden, NotFound, InvalidState, ValidationFailed, BoardOnOrder]),
  }),
  /** Every open line by the rules of `cancelOrderLine`, all or none. Lines already shipped stay. */
  Rpc.make("cancelSalesOrder", {
    payload: CancelSalesOrderInput,
    success: SalesOrder,
    error: Schema.Union([Forbidden, NotFound, InvalidState, ValidationFailed, BoardOnOrder]),
  }),
  /**
   * While nothing on it has shipped, been drafted to ship or been invoiced. The new customer must
   * be able to order, in the same currency, and every item must be theirs or a stock item. Lines at
   * a price on file take the new customer's; one nothing prices keeps its own as a typed one. The
   * acknowledgement counts as never sent, and the order's status links stop working.
   */
  Rpc.make("changeOrderCustomer", {
    payload: ChangeOrderCustomerInput,
    success: SalesOrder,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * The customer's other orders with this PO on them or a line, newest first, cancelled ones left
   * out: a warning that an order may be entered twice.
   */
  Rpc.make("listOrdersWithPo", {
    payload: ListOrdersWithPoInput,
    success: Schema.Array(OrderWithPo),
  }),
  /**
   * BOLs can be made once the payments cover what was asked, or one of them says to ship anyway.
   * Refused on a cancelled order, for a date to come, or shipping anyway with no reason.
   */
  Rpc.make("recordOrderPayment", {
    payload: RecordOrderPaymentPayload,
    success: SalesOrder,
    error: Schema.Union([NeedsConfirming, NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("removeOrderPayment", {
    payload: {
      paymentId: RowId,
      reason: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(500)),
    },
    success: SalesOrder,
    error: NotFound,
  }),
  /** A null reason clears it. */
  Rpc.make("setOrderPriceHold", {
    payload: { orderNo: PositiveInt, reason: PriceHoldReason },
    success: SalesOrder,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Puts an open line that has shipped nothing on another item. Its job follows while nothing has
   * been booked, issued or received on it; its steps are replaced when the new route differs. A
   * started or complete job, a bought-in or kit line, or outside work is refused with what to do
   * instead.
   */
  Rpc.make("changeOrderLineItem", {
    payload: ChangeOrderLineItemInput,
    success: OrderLineItemChanged,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /** What `changeOrderLineItem` would do, without doing it. */
  Rpc.make("previewOrderLineItemChange", {
    payload: PreviewOrderLineItemChangeInput,
    success: OrderLineItemChangePreview,
    error: NotFound,
  }),
  /** Open lines whose item has a later approved or live version, with why any can't be switched. */
  Rpc.make("listOutdatedOrderLines", {
    payload: ListOutdatedOrderLinesInput,
    success: Schema.Array(OutdatedOrderLine),
  }),
  /**
   * Refused once decided, or when the line is no longer open on that item; a price cut also takes
   * whoever may approve a quote (`Forbidden`).
   */
  Rpc.make("decideOrderLinePriceChange", {
    payload: DecideOrderLinePriceChangeInput,
    success: SalesOrderLine,
    error: Schema.Union([NotFound, InvalidState, Forbidden]),
  }),
  Rpc.make("rollBackOrderLinePrices", {
    payload: RollBackOrderLinePricesInput,
    success: Schema.Array(SalesOrderLine),
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("setOrderCharges", {
    payload: SetOrderChargesInput,
    success: Schema.Array(SalesOrderCharge),
    error: Schema.Union([
      NeedsConfirming,
      ValidationFailed,
      NotFound,
      InvalidState,
      UnknownReference,
    ]),
  }),
  Rpc.make("getOrderAcknowledgement", {
    payload: { orderNo: PositiveInt },
    success: OrderAcknowledgement,
    error: NotFound,
  }),
  /** Sent to the customer now, by the caller; a cancelled order's too. */
  Rpc.make("markOrderAcknowledgementSent", {
    payload: { orderNo: PositiveInt },
    success: OrderAcknowledgement,
    error: NotFound,
  }),
  Rpc.make("listOrderAcknowledgements", {
    payload: ListOrderAcknowledgementsInput,
    success: Schema.Array(OrderAcknowledgement),
    error: ValidationFailed,
  }),
  /** All or none. */
  Rpc.make("markOrderAcknowledgementsSent", {
    payload: {
      orderNos: Schema.NonEmptyArray(PositiveInt).check(
        Schema.isMaxLength(MAX_ACKNOWLEDGEMENT_BATCH),
      ),
    },
    success: Schema.Array(OrderAcknowledgement),
    error: NotFound,
  }),
).middleware(Authentication) {}
