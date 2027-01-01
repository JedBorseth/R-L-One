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

/** A payment the customer made on an order before it shipped. QuickBooks keeps the money. */
export const OrderPayment = Schema.Struct({
  id: RowId,
  receivedOn: IsoDate,
  /** In the order's currency. Null without `prices.view`. */
  amount: Schema.NullOr(Schema.Number),
  /** It lets the order ship though less was paid than asked: `note` says why. */
  releases: Schema.Boolean,
  /** The cheque, transfer or card reference. */
  reference: Schema.String,
  note: Schema.String,
  recordedAt: Schema.Date,
  recordedBy: Schema.NullOr(Schema.String),
});
export type OrderPayment = typeof OrderPayment.Type;

/** An order its customer pays for before it ships (docs/sales.md, "Prepayment"). */
export const OrderPrepayment = Schema.Struct({
  /** The customer is on pro forma and this order is one it prepays (`Customer.prepayOrders`). */
  required: Schema.Boolean,
  /** Less is paid than was asked, and nobody let it ship anyway: no BOL can be made for it. */
  due: Schema.Boolean,
  /**
   * What the customer is asked for before it ships, tax included, in the order's currency: its
   * deposit invoices and goods billed ahead less their credits, or all of the order when nothing
   * is billed yet. Null without `prices.view`, as `paid` is.
   */
  asked: Schema.NullOr(Schema.Number),
  /** What its payments come to. */
  paid: Schema.NullOr(Schema.Number),
  payments: Schema.Array(OrderPayment),
});
export type OrderPrepayment = typeof OrderPrepayment.Type;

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

/** `OrderStage` (Summary.ts, which can't be imported here without a cycle). */
const OrderStage = Schema.Literals(orderStages);

/**
 * Sales orders: a header per customer order with numbered lines (one part each) and extra
 * charges. A manufactured line owns a works order (see `Production.ts`); despatch keeps
 * `despatchedQty` in step.
 */

/**
 * Canadian dollars per one unit of an order's (or invoice's) currency: the US$ selling divisor
 * (quoting settings `usdSell`) on the day the order was entered, which its Canadian dollar
 * prices were converted at. Null in Canadian dollars, and on a foreign-currency order entered
 * before orders kept a rate (docs/sales.md, "Orders in US dollars").
 */
export const ExchangeRate = Schema.NullOr(Positive);
export type ExchangeRate = typeof ExchangeRate.Type;

/**
 * How a line is fulfilled. `sales_and_works` makes and sells, `works_only` makes without
 * invoicing, `sales_only` sells existing stock, `bought_in` is bought from a supplier, `stock`
 * is a stock line.
 */
export const SalesOrderType = Schema.Literals([
  "sales_and_works",
  "works_only",
  "sales_only",
  "bought_in",
  "stock",
]);
export type SalesOrderType = typeof SalesOrderType.Type;

/** Order types a user picks when converting a quote; bought-in specs are detected. */
export const SalesOrderEntryType = Schema.Literals(["sales_and_works", "works_only", "sales_only"]);
export type SalesOrderEntryType = typeof SalesOrderEntryType.Type;

export const SalesOrderStatus = Schema.Literals(salesOrderStatuses);
export type SalesOrderStatus = typeof SalesOrderStatus.Type;

/**
 * Where an order's acknowledgement stands: never marked sent, sent and still what the order
 * says, or sent and the order changed since (its PO, delivery address, special instructions,
 * lines or charges), so it should go again (docs/quote-to-invoice-gaps.md 2.6).
 */
export const AcknowledgementState = Schema.Literals(["not_sent", "sent", "changed"]);
export type AcknowledgementState = typeof AcknowledgementState.Type;

/**
 * Where a line's price came from: the spec's quantity break (a first order), the customer's
 * price bands (a repeat) or keyed by hand. Null on lines entered before this was recorded.
 */
export const PriceSource = Schema.Literals(["break", "band", "manual"]);
export type PriceSource = typeof PriceSource.Type;

/**
 * Order entry refused a line whose value is below the minimum order value of the quantity
 * break it is priced at. Enter it again with `acceptBelowMinimum` to take it anyway.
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
 * Order line flags (OrderlineBOX's Exact Qty?, Disposable Pallets? and V on Flats?).
 * `exactQty`: the customer takes exactly the quantity ordered, so a despatch may not ship
 * over it by the over/under %. `disposablePallets`: the goods go on one-way pallets.
 * `vOnFlats`: the print is V on flats. All three print on the job sheet, the first two on the
 * acknowledgement, and disposable pallets on the BOL.
 * `rush`: the line is wanted before others; its job, plan, tablet and delivery cards say so, and
 * so does the acknowledgement.
 */
export const OrderLineFlags = {
  exactQty: Schema.Boolean,
  disposablePallets: Schema.Boolean,
  vOnFlats: Schema.Boolean,
  rush: Schema.optionalKey(Schema.Boolean),
};

/** The flags as optional inputs; each defaults to false on a new line. */
export const OrderLineFlagsInput = {
  exactQty: Schema.optionalKey(Schema.Boolean),
  disposablePallets: Schema.optionalKey(Schema.Boolean),
  vOnFlats: Schema.optionalKey(Schema.Boolean),
  rush: Schema.optionalKey(Schema.Boolean),
};

/**
 * Cancelling an order line, or a job, whose job has board still to come on a board PO
 * (`cancelOrderLine` or `cancelWorksOrder` without `boardPo`): say whether to cancel that
 * board or keep it. `printedOn` is set on a line whose PO was printed and is locked: it is
 * kept, not cancelled.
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
 * What cancelling an order line or a job does to board on order for the job: `cancel` cancels
 * the board PO lines nothing has been received on (needs `purchasing.edit`), `keep` leaves them
 * to come in as free stock. Either way a line part received, or on a PO printed and locked, is
 * unlinked from the job, and board already received for the job is freed.
 */
export const CancelLineBoardPo = Schema.Literals(["cancel", "keep"]);
export type CancelLineBoardPo = typeof CancelLineBoardPo.Type;

/**
 * Cancelling an order line whose item is bought in on a back-to-back PO: `cancel` cancels the
 * PO lines with it (needs `purchasing.edit`). Without it, or when a PO line has had goods
 * received or its PO is printed and locked, the order line is not cancelled.
 */
export const CancelLineBoughtInPo = Schema.Literal("cancel");
export type CancelLineBoughtInPo = typeof CancelLineBoughtInPo.Type;

/**
 * Cancelling an order line whose job has already put finished stock on pallets
 * (`OrderLineAmendmentPreview.jobMadeQty`): `waste` writes it off, `stock` keeps it as free
 * stock of the item. Asked for whenever there is any; the job is completed with the line.
 */
export const CancelLineMadeStock = Schema.Literals(["waste", "stock"]);
export type CancelLineMadeStock = typeof CancelLineMadeStock.Type;

/**
 * A PO line bought for an order line: its item bought in whole (`bought_in`, a back-to-back
 * PO), or its job's board (`board`, a board PO raised for the job). Amending the order line can
 * change it, and cancelling the line can cancel it, in the same action
 * (`AmendOrderLineInput.purchaseLines`, `cancelOrderLine`'s `boughtInPo` and `boardPo`).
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
  /** The PO was printed on this day and is locked until it is unlocked. */
  printedOn: Schema.NullOr(IsoDate),
  /**
   * Why the line can be neither changed nor cancelled with the order line (goods received on
   * it, or its PO locked); null when it can.
   */
  locked: Schema.NullOr(Schema.String),
  /**
   * What the previewed quantity makes it: the new order quantity for a bought-in line ordered
   * in the order line's terms, the board scaled with the job's quantity for a board line. Null
   * when it is locked or nothing works it out (`note` says why).
   */
  proposedQuantity: Schema.NullOr(Schema.Number),
  note: Schema.String,
}) {}

/** A PO line to change with an order line's amendment: its new quantity. */
export const PurchaseLineChange = Schema.Struct({
  id: RowId,
  quantity: Positive.check(atMost("quantity")),
});
export type PurchaseLineChange = typeof PurchaseLineChange.Type;

// ---------------------------------------------------------------------------------------
// Outputs

/**
 * The delivery trip an order line is planned on before it ships (`planOrderLines`,
 * docs/transport.md): `planned` while the trip is being built, `dispatched` once its truck
 * has left. A trip marked done gives its lines back, so it never shows here.
 */
export const OrderLineTrip = Schema.Struct({
  tripNo: RowId,
  tripDate: IsoDate,
  status: Schema.Literals(["planned", "dispatched"]),
});
export type OrderLineTrip = typeof OrderLineTrip.Type;

/**
 * Where an order line goes when it has a ship-to of its own: one of the customer's delivery
 * addresses, or the account's own address when `deliveryAddressId` is null. The number is null
 * and the name "" for the account's.
 */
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
  /** The spec and version the part was made from; null for non-finished parts. */
  specNo: Schema.NullOr(ItemNo),
  versionNo: Schema.NullOr(Schema.Int),
  /** Item flags (Setup > Item flags). */
  flagIds: Schema.optionalKey(FlagIds),
  description: Schema.String,
  /**
   * What the customer calls the item (BOX32): the spec version's customer ref, printed as
   * "Your ref" on their paperwork. Empty when not set.
   */
  customerRef: Schema.String,
  orderType: SalesOrderType,
  quantity: Schema.Number,
  /** The order's currency: the line's price and value are in it. */
  currencyCode: Code,
  /** The order's rate, which brings them to Canadian dollars to add up. */
  exchangeRate: ExchangeRate,
  /**
   * Selling price per `priceUnitCode` (EAC = each, THO = per thousand, LOT = the line);
   * null for staff without `prices.view`.
   */
  price: Schema.NullOr(Schema.Number),
  priceUnitCode: Code,
  /** Cost per each, from the spec's quantity breaks; null for staff without `costs.view`. */
  costPrice: Schema.NullOr(Schema.Number),
  /** quantity / unit per-value x price (LOT: price); null without `prices.view`. */
  lineValue: Schema.NullOr(Schema.Number),
  /**
   * What is left to ship of it is worth, in the order's currency; 0 once the line is closed. Null
   * for staff without `prices.view`.
   */
  outstandingValue: Schema.NullOr(Schema.Number),
  dueOn: IsoDate,
  /**
   * The day the line's next delivery is due: its earliest call-off not fully shipped, else
   * `dueOn`. An open line is late once this has passed.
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
  /** The country the line ships to (two letters): anywhere but Canada is cross-border. */
  shipToCountry: Schema.String,
  despatchedQty: Schema.Number,
  /**
   * Billed on a manual invoice ahead of despatch and not shipped yet: the despatch that ships
   * it does not bill it again (docs/departures.md).
   */
  billedAheadQty: Schema.Number,
  outstandingQty: Schema.Number,
  status: SalesOrderStatus,
  worksOrderNo: Schema.NullOr(Schema.Int),
  /** The trip an open line with something left to ship is planned on; null for none. */
  plannedTrip: Schema.NullOr(OrderLineTrip),
  priceSource: Schema.NullOr(PriceSource),
  /** The latest customer price increase the price includes; null for none. */
  priceIncreaseId: Schema.NullOr(RowId),
  priceIncreaseName: Schema.NullOr(Schema.String),
  /** The price before that increase: what a roll-back puts back. */
  preIncreasePrice: Schema.NullOr(Schema.Number),
  /**
   * Set when the line was put back to its price before a customer increase, as an exception:
   * when, by whom (name, else email), why, from which increase and from what price.
   */
  rolledBackAt: Schema.NullOr(Schema.Date),
  rolledBackBy: Schema.NullOr(Schema.String),
  rollbackReason: Schema.String,
  rolledBackIncreaseName: Schema.NullOr(Schema.String),
  rolledBackFrom: Schema.NullOr(Schema.Number),
  /** The break's minimum order value when the line is below it and someone accepted that. */
  belowMinOrderValue: Schema.NullOr(Schema.Number),
  belowMinAcceptedBy: Schema.NullOr(Schema.String),
  /**
   * What each pallet costs the customer, CAD: the item's price when the line was entered, or as
   * changed here since. 0 for free, null for no pallet charge and without `prices.view`. The
   * order shows an estimate (`palletEstimate`); each despatch's invoice bills its own pallets.
   */
  palletPrice: PalletPrice,
  /** Pieces per pallet on the line's item; null when it has none. */
  palletQty: Schema.NullOr(Schema.Int),
  ...OrderLineFlags,
  createdAt: Schema.Date,
}) {}

export class SalesOrderCharge extends Schema.Class<SalesOrderCharge>("SalesOrderCharge")({
  id: RowId,
  description: Schema.String,
  /** Null for staff without `prices.view`. */
  value: Schema.NullOr(Schema.Number),
  /**
   * The charge item it is (a `charge_type` code), whose income account its invoice line goes to;
   * null when it was only typed.
   */
  chargeType: Schema.NullOr(Schema.String),
  /** Invoiced with every despatch (pallets) rather than once (tooling). */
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
  /** The order's currency: its values are in it. */
  currencyCode: Code,
  /** C$ for 1 of the order's currency when it was entered; null in Canadian dollars. */
  exchangeRate: Schema.NullOr(Schema.Number),
  lineCount: Schema.Int,
  /** Value of the lines not cancelled; null for staff without `prices.view`. */
  orderValue: Schema.NullOr(Schema.Number),
  /** Value still to despatch on open lines; null without `prices.view`. */
  outstandingValue: Schema.NullOr(Schema.Number),
  /** Earliest `nextDueOn` of an open line. */
  nextDueOn: Schema.NullOr(IsoDate),
  createdAt: Schema.Date,
  acknowledgement: AcknowledgementState,
  /** The customer's sales rep (a `rep` code); null when the customer has none. */
  repCode: Schema.NullOr(Code),
  /**
   * How far an open order has got in production (`OrdersByStage` says which is which); null
   * once it is complete or cancelled.
   */
  stage: Schema.NullOr(OrderStage),
  /** Open lines at a price typed by hand rather than one on file (`PriceSource` manual). */
  typedPriceLines: Schema.Int,
  /** On hold for a price dispute (`PriceHold`): its invoices can't be issued. */
  priceHeld: Schema.Boolean,
  /** Open, and waiting for its customer's payment before it can ship (`OrderPrepayment.due`). */
  prepaymentDue: Schema.Boolean,
  /** Waiting still, with some of it paid. */
  partPaid: Schema.Boolean,
  /** A line not cancelled ships outside Canada (`isCrossBorder`). */
  crossBorder: Schema.Boolean,
  /** Complete, and a load did not all arrive (`SalesOrder.undelivered`). */
  undelivered: Schema.Boolean,
  /** Complete, with a line closed before all of it shipped. */
  closedShort: Schema.Boolean,
}) {}

/**
 * The order book's price filter: an open line at a typed price, a price-dispute hold, or a
 * payment to come before it ships.
 */
export const OrderPriceFlag = Schema.Literals(["typed", "held", "unpaid"]);
export type OrderPriceFlag = typeof OrderPriceFlag.Type;

/**
 * What an amendment did to the line's price: `keep` left it, `reprice` took it from the
 * spec's break for exactly what the order takes of the item, else the customer's price bands, `set` is a
 * price staff typed. The customer's price list never changes (go-live questionnaire Q3).
 */
export const AmendPriceOption = Schema.Literals(["keep", "reprice", "set"]);
export type AmendPriceOption = typeof AmendPriceOption.Type;

/** Where a re-priced line's price came from. */
export const RepriceSource = Schema.Literals(["spec_break", "customer_price"]);
export type RepriceSource = typeof RepriceSource.Type;

/**
 * What amending a kit line does to one of its components (docs/departures.md,
 * "Kits"):
 *
 * - `job`: its component job is resized (to 0: cancelled), re-dated, or both;
 * - `new_job`: another component job is raised for the extra, when none is left to enlarge;
 * - `stock`: how much of it is held for the kit, from stock or made by its jobs;
 * - `to_order`: how much of a bought-in part has still to be ordered.
 */
export const KitComponentChangeKind = Schema.Literals(["job", "new_job", "stock", "to_order"]);
export type KitComponentChangeKind = typeof KitComponentChangeKind.Type;

export class KitComponentChange extends Schema.Class<KitComponentChange>("KitComponentChange")({
  kind: KitComponentChangeKind,
  partNo: Schema.String,
  description: Schema.String,
  /** The component job; null for stock and parts to order, and for a job not raised yet. */
  worksOrderNo: Schema.NullOr(Schema.Int),
  quantityFrom: Schema.Number,
  quantityTo: Schema.Number,
  /** A job's due date before and after; both null when it does not move. */
  dueFrom: Schema.NullOr(IsoDate),
  dueTo: Schema.NullOr(IsoDate),
}) {}

/**
 * One change to an order line's quantity, due date or price: who made it, the values before
 * and after, the options chosen and what happened to the line's works order.
 */
export class SalesOrderLineAmendment extends Schema.Class<SalesOrderLineAmendment>(
  "SalesOrderLineAmendment",
)({
  id: RowId,
  lineId: RowId,
  lineNo: Schema.Int,
  amendedAt: Schema.Date,
  /** Their name, else email; null for changes made by an import. */
  amendedBy: Schema.NullOr(Schema.String),
  oldQuantity: Schema.Number,
  newQuantity: Schema.Number,
  oldDueOn: IsoDate,
  newDueOn: IsoDate,
  /** The prices need `prices.view` and the cost prices `costs.view`; null without them. */
  oldPrice: Schema.NullOr(Schema.Number),
  newPrice: Schema.NullOr(Schema.Number),
  priceUnitCode: Code,
  priceOption: AmendPriceOption,
  oldCostPrice: Schema.NullOr(Schema.Number),
  newCostPrice: Schema.NullOr(Schema.Number),
  /** The line's works order at the time, if it had one. */
  worksOrderNo: Schema.NullOr(Schema.Int),
  /** The job's quantity before and after; both null when the job quantity did not change. */
  jobQuantityFrom: Schema.NullOr(Schema.Number),
  jobQuantityTo: Schema.NullOr(Schema.Number),
  /** The job's due date before and after; both null when it did not move. */
  jobDueFrom: Schema.NullOr(IsoDate),
  jobDueTo: Schema.NullOr(IsoDate),
  /** A kit line: what happened to its components. */
  kitChanges: Schema.Array(KitComponentChange),
  note: Schema.String,
}) {}

/**
 * Another open line of the order for the same item, whose price changes with how many of the item
 * the order takes: a break is set by all its lines together (docs/departures.md, "A price break is
 * set by the item's whole quantity on the order"). Only a line at a price on file is one: a typed,
 * rolled-back or lot price stays, as does one whose new item's price awaits approval.
 */
export class OtherLinePrice extends Schema.Class<OtherLinePrice>("OtherLinePrice")({
  lineId: RowId,
  lineNo: Schema.Int,
  quantity: Schema.Number,
  priceUnitCode: Code,
  /** Its price now and re-priced; null without `prices.view`. */
  price: Schema.NullOr(Schema.Number),
  newPrice: Schema.NullOr(Schema.Number),
}) {}

/**
 * What amending a line to a new quantity or due date would do, before staff choose: the
 * price it would re-price to, the cost price it takes, and whether its job can follow.
 */
export class OrderLineAmendmentPreview extends Schema.Class<OrderLineAmendmentPreview>(
  "OrderLineAmendmentPreview",
)({
  lineId: RowId,
  quantity: Schema.Number,
  dueOn: IsoDate,
  /** Null without `prices.view`, as are the re-priced price and its source. */
  price: Schema.NullOr(Schema.Number),
  priceUnitCode: Code,
  /** The price at the new quantity; null when nothing prices it (see `repriceNote`). */
  repricedPrice: Schema.NullOr(Schema.Number),
  repriceSource: Schema.NullOr(RepriceSource),
  repriceNote: Schema.String,
  /**
   * The minimum order value of the break `orderQuantity` falls in, when it has one. An
   * amendment that leaves that many, at the line's price, below it needs `acceptBelowMinimum`.
   * Null without `prices.view`.
   */
  minimum: Schema.NullOr(
    Schema.Struct({ breakQuantity: Schema.Number, minOrderValue: Schema.Number }),
  ),
  /**
   * How many of the item the order would take on all its lines, this one included: what its break
   * and `minimum` go by.
   */
  orderQuantity: Schema.Number,
  /** The order's other lines for the item that `repriceOtherLines` would re-price. */
  otherLines: Schema.Array(OtherLinePrice),
  /** How many the price is for: 1 each, 1000 per thousand, 0 a lot. */
  priceUnitPer: Schema.Number,
  /** Null without `costs.view`. */
  costPrice: Schema.NullOr(Schema.Number),
  /** The cost per each at the new quantity, from the spec's quantity breaks. */
  newCostPrice: Schema.NullOr(Schema.Number),
  worksOrderNo: Schema.NullOr(Schema.Int),
  jobStatus: Schema.NullOr(Schema.String),
  jobQuantity: Schema.NullOr(Schema.Number),
  jobDueOn: Schema.NullOr(IsoDate),
  /**
   * The job's quantity can change: it is open with no bookings, receipts or material issued,
   * and for a kit, no started component job would make more than the kits need.
   */
  jobQuantityCanFollow: Schema.Boolean,
  /** The job's due date can move: it is open or in progress. */
  jobDueCanFollow: Schema.Boolean,
  /** Why the job cannot follow, or what to check if it does (a board PO raised for it). */
  jobNotes: Schema.Array(Schema.String),
  /**
   * The job's steps still planned after the new due date, and who is told; null when none is.
   * Null too while the due date stays.
   */
  jobPlannedLate: Schema.NullOr(Schema.String),
  /**
   * Something has been booked, issued or received on the job: cancelling the line completes
   * it as it stands rather than cancelling it.
   */
  jobStarted: Schema.Boolean,
  /**
   * Finished stock the job has made that is still on its pallets: cancelling the line asks
   * whether it goes to waste or to stock (`CancelLineMadeStock`).
   */
  jobMadeQty: Schema.Number,
  /** A kit line: what its components would do if the job's quantity and due date followed. */
  kitChanges: Schema.Array(KitComponentChange),
  /** PO lines bought for the line or its job's board, still to come. */
  purchaseLines: Schema.Array(LinkedPurchaseLine),
  /**
   * The trip the line is planned on. A new due date leaves it there unless the amendment asks
   * for `removeFromTrip`, which only a trip still `planned` allows.
   */
  plannedTrip: Schema.NullOr(OrderLineTrip),
}) {}

/**
 * What happened to the line's price when it changed item: it `kept` its price, `changed` to the
 * new item's (with `prices.edit`), or kept it with the new one `awaiting_approval`.
 */
export const ItemChangePrice = Schema.Literals(["kept", "changed", "awaiting_approval"]);
export type ItemChangePrice = typeof ItemChangePrice.Type;

/** An order line put on another item (`changeOrderLineItem`), and what staff should check. */
export class OrderLineItemChanged extends Schema.Class<OrderLineItemChanged>(
  "OrderLineItemChanged",
)({
  line: SalesOrderLine,
  /** The job moved with the line (false when the line has no job). */
  jobFollowed: Schema.Boolean,
  /** What to check: a job sheet to reprint, steps replaced, board chosen for the old item. */
  notes: Schema.Array(Schema.String),
  price: ItemChangePrice,
}) {}

/**
 * What putting a line on another item would do (`previewOrderLineItemChange`): whether it is
 * refused and why, whether the job follows, and the line's price and cost beside the new item's.
 */
export class OrderLineItemChangePreview extends Schema.Class<OrderLineItemChangePreview>(
  "OrderLineItemChangePreview",
)({
  fromPartNo: Schema.String,
  toPartNo: Schema.String,
  /** Why the change would be refused, with what to do instead; null when it can be made. */
  refusal: Schema.NullOr(Schema.String),
  /** The line's job would move with it. */
  jobFollows: Schema.Boolean,
  /** What to check after: a job sheet to reprint, steps replaced, board on order, a sample. */
  notes: Schema.Array(Schema.String),
  priceUnitCode: Code,
  /** The line's price; null without `prices.view`. */
  price: Schema.NullOr(Schema.Number),
  /**
   * The new item's price for the line's quantity, as order entry would give it (its quoted
   * break, else the customer's price list); null when nothing prices it, or without
   * `prices.view`.
   */
  newPrice: Schema.NullOr(Schema.Number),
  /** Where the new price comes from, or why there is none. */
  newPriceNote: Schema.String,
  /**
   * What each pallet costs the customer, on the line and on the new item, in the order's
   * currency; null for no pallet charge, and without `prices.view`.
   */
  palletPrice: PalletPrice,
  newPalletPrice: PalletPrice,
  /**
   * The new item's price, or its price per pallet, differs from the line's: "Use new price" is
   * offered, and takes both.
   */
  priceDiffers: Schema.Boolean,
  /** The line's cost each, and the new item's; null without `costs.view`. */
  costPrice: Schema.NullOr(Schema.Number),
  newCostPrice: Schema.NullOr(Schema.Number),
}) {}

/**
 * A new item's price asked for when a line changed item, by someone without `prices.edit`
 * (`changeOrderLineItem` with `useNewPrice`). The line keeps its price until someone with it
 * approves or rejects the change (`decideOrderLinePriceChange`).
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
  /** `item`: a new item's price. `cut`: a price typed below the one on file (`priceCuts`). */
  kind: Schema.Literals(["item", "cut"]),
  /** Null without `prices.view`. For a cut, the old one is the price on file. */
  oldPrice: Schema.NullOr(Schema.Number),
  newPrice: Schema.NullOr(Schema.Number),
  /** Why the price was cut; empty for a new item's price. */
  reason: Schema.String,
  /** Why a cut needs approval: its margin; empty without `margins.view`. */
  approvalWhy: Schema.String,
  /** The line's price per pallet and the new item's, which approving takes too. */
  oldPalletPrice: PalletPrice,
  newPalletPrice: PalletPrice,
  requestedAt: Schema.Date,
  /** Their name, else email; null when nobody was signed in. */
  requestedBy: Schema.NullOr(Schema.String),
}) {}

/**
 * The last price typed on a line below the quoted or approved one (docs/sales.md, "A price below
 * the quoted one"), once it was taken or refused; one still waiting is an `OrderLinePriceChange`.
 */
export class OrderLinePriceCut extends Schema.Class<OrderLinePriceCut>("OrderLinePriceCut")({
  id: RowId,
  lineId: RowId,
  lineNo: Schema.Int,
  partNo: Schema.String,
  priceUnitCode: Code,
  /** The price on file it is below, and the price typed; null without `prices.view`. */
  fromPrice: Schema.NullOr(Schema.Number),
  price: Schema.NullOr(Schema.Number),
  reason: Schema.String,
  /** `applied`: nobody had to approve it. */
  status: Schema.Literals(["applied", "approved", "rejected"]),
  at: Schema.Date,
  by: Schema.NullOr(Schema.String),
  /** Who approved or refused it. */
  decidedBy: Schema.NullOr(Schema.String),
}) {}

/**
 * An open line, or its job, on an older version of its item than the latest approved or live
 * one (`listOutdatedOrderLines`): "Switch to latest version" puts it on that one.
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
  /** The order's currency, and its rate to Canadian dollars; null in Canadian dollars. */
  currencyCode: Code,
  exchangeRate: Schema.NullOr(Schema.Number),
  /** The latest approved or live version of the item. */
  latestVersionNo: Schema.Int,
  latestPartNo: Schema.String,
  outstandingQty: Schema.Number,
  dueOn: IsoDate,
  woNo: Schema.NullOr(Schema.Int),
  /**
   * Why the line stays on its version: part of it has shipped, its job has started (production
   * booked, board issued or stock received) or is complete, or it is bought in. Null when it
   * can be switched.
   */
  lockedReason: Schema.NullOr(Schema.String),
}) {}

/** A quote an order came from: its number in the address, and as it is printed (CPP0001). */
export const OrderQuote = Schema.Struct({ quoteNo: Schema.Int, reference: Schema.String });
export type OrderQuote = typeof OrderQuote.Type;

/** A BOL line of an order whose goods did not all arrive (`SalesOrder.undelivered`). */
export const OrderUndelivered = Schema.Struct({
  despatchNo: Schema.Int,
  salesOrderLineId: RowId,
  /** `short`, `refused` or `not_delivered`. */
  outcome: DeliveryOutcome,
  shipped: Schema.Number,
  /** How much of it did not arrive; null for a load that came short with nobody counting. */
  missing: Schema.NullOr(Schema.Number),
  /** What became of a load refused or not delivered (`notOnTimeText`); null for one short. */
  why: Schema.optionalKey(Schema.NullOr(NotOnTimeWhy)),
});
export type OrderUndelivered = typeof OrderUndelivered.Type;

/**
 * Tooling a cancelled order was to bill that nobody is billed for now, though orders for the item
 * were taken without it because this one was to pay.
 */
export class OrderUnbilledTooling extends Schema.Class<OrderUnbilledTooling>(
  "OrderUnbilledTooling",
)({
  specNo: Schema.String,
  /** The charges' names: "Cutting die". */
  charges: Schema.Array(Schema.String),
  /** The open and shipped orders for it, either of which can carry the charge. */
  orderNos: Schema.Array(Schema.Int),
}) {}

export class SalesOrder extends Schema.Class<SalesOrder>("SalesOrder")({
  orderNo: Schema.Int,
  customerCode: AccountCode,
  customerName: Schema.String,
  /** The customer is a cash account (go-live questionnaire S7); shown, not acted on. */
  customerCashAccount: Schema.Boolean,
  /** The customer asks for a PO on every order: an invoice without one needs a reason to issue. */
  customerPoRequired: Schema.Boolean,
  orderDate: IsoDate,
  customerPo: Schema.String,
  deliveryAddressId: Schema.NullOr(RowId),
  specialInstructions: Schema.String,
  /** Who at the customer placed the order. Null, and "", without `contacts.view`. */
  contactId: Schema.NullOr(RowId),
  contactName: Schema.String,
  /** The quotes its lines were priced on, as on its acknowledgement, oldest first. */
  quotes: Schema.Array(OrderQuote),
  status: SalesOrderStatus,
  /**
   * The currency the order is priced and invoiced in: its customer's when it was entered,
   * never changed after.
   */
  currencyCode: Code,
  exchangeRate: ExchangeRate,
  createdAt: Schema.Date,
  updatedAt: Schema.Date,
  /** When the order acknowledgement was last marked sent; null if never. */
  ackSentAt: Schema.NullOr(Schema.Date),
  /** Who marked it sent (their name, else email). */
  ackSentBy: Schema.NullOr(Schema.String),
  /** The order changed since the acknowledgement was marked sent; false when never sent. */
  ackChangedSinceSent: Schema.Boolean,
  lines: Schema.Array(SalesOrderLine),
  charges: Schema.Array(SalesOrderCharge),
  /** Quantity, due date and price changes to the lines, newest first. */
  amendments: Schema.Array(SalesOrderLineAmendment),
  /** New item prices and price cuts awaiting approval, oldest first (`OrderLinePriceChange`). */
  priceChanges: Schema.Array(OrderLinePriceChange),
  /** Lines whose price was typed below the quoted one, and why (`OrderLinePriceCut`). */
  priceCuts: Schema.Array(OrderLinePriceCut),
  /** On a cancelled order: its tooling nobody is billed for now (`OrderUnbilledTooling`). */
  unbilledTooling: Schema.Array(OrderUnbilledTooling),
  /** On hold for a price dispute; null when it is not. */
  priceHold: Schema.NullOr(PriceHold),
  /** Payment before shipping; null when the order needs none and has none. */
  prepayment: Schema.NullOr(OrderPrepayment),
  /** Invoices billing this order that are not issued yet, lowest number first. */
  pendingInvoiceNos: Schema.Array(Schema.Int),
  /**
   * What shipped and the customer did not get, by BOL line, until a return, a credit or a decision
   * deals with it. An order can be complete, all of it shipped, and still owe this.
   */
  undelivered: Schema.Array(OrderUndelivered),
}) {}

/** Pieces of `lines` that shipped and did not arrive, as far as anyone counted. */
export const undeliveredQty = (lines: ReadonlyArray<OrderUndelivered>): number =>
  lines.reduce((sum, l) => sum + (l.missing ?? 0), 0);

/** Another order of the same customer with the same PO (`listOrdersWithPo`). */
export const OrderWithPo = Schema.Struct({
  orderNo: Schema.Int,
  orderDate: IsoDate,
  status: SalesOrderStatus,
});
export type OrderWithPo = typeof OrderWithPo.Type;

/** The result of adding a line: the whole order and the new line. */
export class SalesOrderLineCreated extends Schema.Class<SalesOrderLineCreated>(
  "SalesOrderLineCreated",
)({
  order: SalesOrder,
  line: SalesOrderLine,
}) {}

/** A delivery of a line's call-off schedule, as the acknowledgement prints it. */
export const AcknowledgementCallOff = Schema.Struct({
  seq: PositiveInt,
  dueOn: IsoDate,
  quantity: Schema.Number,
  /** The customer's release reference; "" when none. */
  reference: Schema.String,
});
export type AcknowledgementCallOff = typeof AcknowledgementCallOff.Type;

/** A line of the acknowledgement: an order line not cancelled. */
export class AcknowledgementLine extends Schema.Class<AcknowledgementLine>("AcknowledgementLine")({
  lineNo: Schema.Int,
  partNo: Schema.String,
  description: Schema.String,
  /** The customer's own reference for the part (spec customer ref). */
  customerRef: Schema.String,
  /** The line's PO when it differs from the order's. */
  customerPo: Schema.String,
  /** The quote's description (the engine's title and board) when the part came from one. */
  quoteDescription: Schema.String,
  quantity: Schema.Number,
  /** Null for staff without `prices.view`, as are `lineValue` and the total. */
  price: Schema.NullOr(Schema.Number),
  priceUnitCode: Code,
  /** "each", "per 1,000", "lot": how the price reads. */
  priceUnitText: Schema.String,
  lineValue: Schema.NullOr(Schema.Number),
  /** Price per pallet and pieces per pallet, for the estimate (`SalesOrderLine`). */
  palletPrice: PalletPrice,
  palletQty: Schema.NullOr(Schema.Int),
  orderType: SalesOrderType,
  dueOn: IsoDate,
  /** The customer's delivery reference (release number) for the line; "" when none. */
  deliveryRef: Schema.String,
  /** Where the line goes when not where the order goes; null when it follows the order. */
  shipTo: Schema.NullOr(PrintedAddress),
  /** Its call-off schedule in date order; empty without one. */
  callOffs: Schema.Array(AcknowledgementCallOff),
  /** Ships no more than ordered: the over/under tolerance is not the line's. */
  exactQty: Schema.Boolean,
  disposablePallets: Schema.Boolean,
  /** The line was taken as a rush. */
  rush: Schema.optionalKey(Schema.Boolean),
}) {}

/**
 * A document on a line's spec marked "remind on acknowledgement" (OrderlineBOX `PCKt001g`):
 * staff send it to the customer with the acknowledgement.
 */
export const AcknowledgementSpecDocument = Schema.Struct({
  /** The order lines whose spec carries it. */
  lineNos: Schema.Array(Schema.Int),
  reference: Schema.String,
  /** Where it is kept: a web address or a file share; "" when only the reference is known. */
  url: Schema.String,
  notes: Schema.String,
});
export type AcknowledgementSpecDocument = typeof AcknowledgementSpecDocument.Type;

/**
 * Everything the order acknowledgement prints: who it is
 * for, their PO, our quote, the ship date, the terms, each line and charge with its price, and
 * the over/under tolerance. Prices come back null for staff without `prices.view`.
 */
export class OrderAcknowledgement extends Schema.Class<OrderAcknowledgement>(
  "OrderAcknowledgement",
)({
  orderNo: Schema.Int,
  orderDate: IsoDate,
  status: SalesOrderStatus,
  customerCode: AccountCode,
  customerName: Schema.String,
  /** The account address: bill to. */
  invoiceAddress: PrintedAddress,
  /** The order's delivery address; null means the account address. */
  deliveryAddress: Schema.NullOr(PrintedAddress),
  /** Empty when the customer has not sent one yet. */
  customerPo: Schema.String,
  /** Who at the customer placed the order; "" when not recorded or without `contacts.view`. */
  orderedBy: Schema.String,
  /** The quotes the order's parts were priced on, as numbered (CPP0001), oldest first. */
  quoteNos: Schema.Array(Schema.String),
  /** The earliest due date of the lines; null with no lines, and on a cancelled order. */
  shipBy: Schema.NullOr(IsoDate),
  paymentTerms: Schema.String,
  currencyCode: Code,
  specialInstructions: Schema.String,
  /** The lines not cancelled; of a cancelled order, those that were. */
  lines: Schema.Array(AcknowledgementLine),
  /** The lines' spec documents to send with the acknowledgement. */
  documents: Schema.Array(AcknowledgementSpecDocument),
  /** Every charge: one-time charges are billed on the first invoice, recurring with each despatch. */
  charges: Schema.Array(SalesOrderCharge),
  /**
   * Lines plus one-time charges; taxes are extra, and so are the pallets, an estimate. 0 on a
   * cancelled order.
   */
  total: Schema.NullOr(Schema.Number),
  /** Quantities may run this % over or under (quoting settings). */
  overUnderPct: Schema.Number,
  ackSentAt: Schema.NullOr(Schema.Date),
  ackSentBy: Schema.NullOr(Schema.String),
  /** The order changed since it was marked sent; false when never sent. */
  changedSinceSent: Schema.Boolean,
  /**
   * How many times it has been revised: 0 for the first the customer gets, 1 for the first one
   * that corrects what they were sent.
   */
  revision: Schema.Int,
  /** What this revision changed from the one before; empty when that is not known. */
  changes: Schema.Array(AckChange),
}) {}

// ---------------------------------------------------------------------------------------
// Inputs

export const ListSalesOrdersInput = Schema.Struct({
  customerCode: Schema.optionalKey(AccountCode),
  status: Schema.optionalKey(SalesOrderStatus),
  /** Order date range, inclusive. */
  fromDate: Schema.optionalKey(IsoDate),
  toDate: Schema.optionalKey(IsoDate),
  /** Only open orders whose acknowledgement was never sent, or changed since it was. */
  awaitingAcknowledgement: Schema.optionalKey(Schema.Boolean),
  ...Paging,
});
export type ListSalesOrdersInput = typeof ListSalesOrdersInput.Type;

/** The columns the order book can be sorted by on the server. */
export const salesOrderSorts = ["orderDate", "orderNo", "customer", "customerPo"] as const;

/**
 * One page of the order book (`pageSalesOrders`): the filters of `listSalesOrders`, plus a
 * search and the order book's faceted filters, all applied on the server. Newest first unless
 * `sort` says otherwise.
 */
export const PageSalesOrdersInput = Schema.Struct({
  customerCode: Schema.optionalKey(AccountCode),
  status: Schema.optionalKey(SalesOrderStatus),
  fromDate: Schema.optionalKey(IsoDate),
  toDate: Schema.optionalKey(IsoDate),
  awaitingAcknowledgement: Schema.optionalKey(Schema.Boolean),
  /** Only orders that count as taken, as the figures of orders taken do: cancelled ones left out. */
  taken: Schema.optionalKey(Schema.Boolean),
  /** Order number, customer PO, customer code or name contains it. */
  search: Schema.optionalKey(Schema.String),
  /** Any of these statuses. */
  statuses: Schema.optionalKey(Schema.Array(SalesOrderStatus)),
  /** Any of these acknowledgement states. */
  acknowledgements: Schema.optionalKey(Schema.Array(AcknowledgementState)),
  ...FollowFilters,
  /** Customers with any of these sales reps; "" stands for customers with none. */
  repCodes: Schema.optionalKey(Schema.Array(Schema.String)),
  /** Open orders with an open line due on or before this day (overdue ones included). */
  dueBy: Schema.optionalKey(IsoDate),
  /** Open orders at any of these production stages. */
  stages: Schema.optionalKey(Schema.Array(OrderStage)),
  /** Open orders with an open line at a typed price, orders on a price hold, or either. */
  priceFlags: Schema.optionalKey(Schema.Array(OrderPriceFlag)),
  sort: Schema.optionalKey(ListSort(salesOrderSorts)),
  ...PageRequest,
});
export type PageSalesOrdersInput = typeof PageSalesOrdersInput.Type;

export const ListOrderLinesInput = Schema.Struct({
  customerCode: Schema.optionalKey(AccountCode),
  partId: Schema.optionalKey(RowId),
  /** Every version of a spec (order history by spec). */
  specNo: Schema.optionalKey(ItemNo),
  status: Schema.optionalKey(SalesOrderStatus),
  /** Open lines with quantity left to despatch. */
  outstandingOnly: Schema.optionalKey(Schema.Boolean),
  dueFrom: Schema.optionalKey(IsoDate),
  dueTo: Schema.optionalKey(IsoDate),
  /** Order date range (orders by date). */
  orderedFrom: Schema.optionalKey(IsoDate),
  orderedTo: Schema.optionalKey(IsoDate),
  /** Lines priced at this customer increase, or rolled back from it. */
  priceIncreaseId: Schema.optionalKey(RowId),
  /**
   * Converted quotes only (orders by date): lines of an order raised by converting a quote,
   * and the first order line of an item made from a quote converted without an order.
   */
  convertedQuotesOnly: Schema.optionalKey(Schema.Boolean),
  ...FollowFilters,
  ...Paging,
});
export type ListOrderLinesInput = typeof ListOrderLinesInput.Type;

/** `listOrderLines` a page at a time, with no cap (`pageOrderLines`). */
export const PageOrderLinesInput = Schema.Struct({ ...ListOrderLinesInput.fields, ...PageRequest });

/**
 * Why a typed price is below the one on file for the quantity (the item's quoted break, else the
 * customer's price list): needed then (`ValidationFailed`), kept on the order, and sent to the
 * people who approve quotes. Under the quotes' minimum margin the line keeps the price on file
 * until one of them approves (`OrderLinePriceChange`).
 */
export const PriceReason = Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200)));

export const CreateOrderFromSpecInput = Schema.Struct({
  specNo: ItemNo,
  /** Defaults to the latest version. */
  versionNo: Schema.optionalKey(PositiveInt),
  /**
   * Who orders it: the spec's customer, or for a house account item (a stock item) any
   * customer but the house account. Needed for a stock item on a new order; with `orderNo`
   * it is the order's customer.
   */
  customerCode: Schema.optionalKey(AccountCode),
  /** Add the line to this open order of the ordering customer; omit for a new order. */
  orderNo: Schema.optionalKey(PositiveInt),
  quantity: PositiveInt.check(atMost("quantity")),
  /**
   * Defaults to the spec break for this quantity, then the customer's price bands, as they
   * stood on the order date (a price increase takes effect on its effective date).
   */
  price: Schema.optionalKey(NonNegative.check(atMost("price"))),
  priceReason: PriceReason,
  /** Take the line although its value is below the break's minimum order value. */
  acceptBelowMinimum: Schema.optionalKey(Schema.Boolean),
  /**
   * Defaults to the spec version's price unit. A `price` per area, weight or pallet is saved as
   * one per 1,000 pieces from the item's size, weight or pallet quantity; refused when that is
   * not on file.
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
  /**
   * A kit: allocate free stock of each component to the kit job before raising component
   * jobs (or proposing purchase orders) for the rest (default true). False makes every
   * component new, and later amendments of the line too.
   */
  useComponentStock: Schema.optionalKey(Schema.Boolean),
});
export type CreateOrderFromSpecInput = typeof CreateOrderFromSpecInput.Type;

export const AddOrderLineInput = Schema.Struct({
  orderNo: PositiveInt,
  /** A finished part of the order's customer, or of the house account (a stock item). */
  partId: RowId,
  quantity: PositiveInt.check(atMost("quantity")),
  /** Defaults to the spec's break for exactly this quantity, then the customer's price bands. */
  price: Schema.optionalKey(NonNegative.check(atMost("price"))),
  priceReason: PriceReason,
  /** Take the line although its value is below the break's minimum order value. */
  acceptBelowMinimum: Schema.optionalKey(Schema.Boolean),
  dueOn: IsoDate,
  planOn: Schema.optionalKey(IsoDate),
  customerPo: Schema.optionalKey(Schema.String),
  deliveryRef: Schema.optionalKey(Schema.String),
  description: Schema.optionalKey(Schema.String),
  /** Raise a works order with the spec version's route (default false: sell from stock). */
  createWorksOrder: Schema.optionalKey(Schema.Boolean),
  ...OrderLineFlagsInput,
  /**
   * A kit: allocate free stock of each component to the kit job before raising component
   * jobs (or proposing purchase orders) for the rest (default true). False makes every
   * component new, and later amendments of the line too.
   */
  useComponentStock: Schema.optionalKey(Schema.Boolean),
});
export type AddOrderLineInput = typeof AddOrderLineInput.Type;

export const UpdateSalesOrderInput = Schema.Struct({
  orderNo: PositiveInt,
  /**
   * Corrects the date the order was placed, which decides the prices it takes around an
   * increase. Refused once any of it has shipped (`InvalidState`).
   */
  orderDate: Schema.optionalKey(IsoDate),
  /**
   * With a new `orderDate`, put the open lines on the prices on file at that date. A price typed
   * by hand, rolled back or awaiting approval stays. Refused once an invoice bills the order.
   */
  repriceLines: Schema.optionalKey(Schema.Boolean),
  /** Copied onto the order's open lines. */
  customerPo: Schema.optionalKey(Schema.String),
  /**
   * With `customerPo`, put it on the order's invoices not issued yet too: this order's lines on
   * them, their header, and shipped lines, wherever they have no PO or the order's old one.
   * One with another PO of its own keeps it.
   */
  updatePendingInvoices: Schema.optionalKey(Schema.Boolean),
  deliveryAddressId: Schema.optionalKey(Schema.NullOr(RowId)),
  specialInstructions: Schema.optionalKey(Schema.String),
  /** The customer's contact who placed it; null clears it. */
  contactId: Schema.optionalKey(Schema.NullOr(RowId)),
  ...Opened,
});
export type UpdateSalesOrderInput = typeof UpdateSalesOrderInput.Type;

/**
 * Re-price the order's other open lines for the same item (`OtherLinePrice`), whose break the
 * change moves: recorded on each line's history. They keep their prices otherwise.
 */
export const RepriceOtherLines = Schema.optionalKey(Schema.Boolean);

/** What to do with everything on order for, or made for, the lines being cancelled. */
const CancelChoices = {
  boardPo: Schema.optionalKey(CancelLineBoardPo),
  boughtInPo: Schema.optionalKey(CancelLineBoughtInPo),
  madeStock: Schema.optionalKey(CancelLineMadeStock),
};

/**
 * Closes a part shipped line with the rest never to ship: `cancelOrderLine`'s choices for what was
 * made or is on order for the rest. Its quantity stays what was ordered.
 */
export const CloseOrderLineShortInput = Schema.Struct({
  lineId: RowId,
  boardPo: Schema.optionalKey(CancelLineBoardPo),
  madeStock: Schema.optionalKey(CancelLineMadeStock),
});
export type CloseOrderLineShortInput = typeof CloseOrderLineShortInput.Type;

/** Cancels every open line of an order, one set of choices for them all. */
export const CancelSalesOrderInput = Schema.Struct({ orderNo: PositiveInt, ...CancelChoices });
export type CancelSalesOrderInput = typeof CancelSalesOrderInput.Type;

export const ChangeOrderCustomerInput = Schema.Struct({
  orderNo: PositiveInt,
  customerCode: AccountCode,
  /** One of the new customer's addresses; null or left out for its account address. */
  deliveryAddressId: Schema.optionalKey(Schema.NullOr(RowId)),
});
export type ChangeOrderCustomerInput = typeof ChangeOrderCustomerInput.Type;

export const ListOrdersWithPoInput = Schema.Struct({
  customerCode: AccountCode,
  customerPo: Schema.NonEmptyString,
  /** The order being looked at, which is not its own duplicate. */
  exceptOrderNo: Schema.optionalKey(PositiveInt),
});
export type ListOrdersWithPoInput = typeof ListOrdersWithPoInput.Type;

export const UpdateOrderLineInput = Schema.Struct({
  lineId: RowId,
  ...Opened,
  /** Not below the despatched quantity; flows to an unstarted works order. */
  quantity: Schema.optionalKey(PositiveInt.check(atMost("quantity"))),
  /**
   * A price keyed by hand; never changes the customer's price bands or the spec's breaks. The
   * line is marked as at a typed price unless it is one on file.
   */
  price: Schema.optionalKey(NonNegative.check(atMost("price"))),
  priceReason: PriceReason,
  /** Flows to an unstarted works order. */
  dueOn: Schema.optionalKey(IsoDate),
  planOn: Schema.optionalKey(Schema.NullOr(IsoDate)),
  customerPo: Schema.optionalKey(Schema.String),
  deliveryRef: Schema.optionalKey(Schema.String),
  /**
   * Where the line goes: one of the customer's delivery addresses, or null for the account's
   * own. The order's own address puts the line back to following its order. The price stays.
   */
  deliveryAddressId: Schema.optionalKey(Schema.NullOr(RowId)),
  description: Schema.optionalKey(Schema.String),
  /** Take the new quantity or price although the line is below its minimum order value. */
  acceptBelowMinimum: Schema.optionalKey(Schema.Boolean),
  /** The price per pallet, in the order's currency (needs `prices.edit`); despatches already invoiced keep theirs. */
  palletPrice: Schema.optionalKey(limited(PalletPrice, "price")),
  ...OrderLineFlagsInput,
});
export type UpdateOrderLineInput = typeof UpdateOrderLineInput.Type;

/**
 * Put an open order line on another item: a newer version of its item (when a correction was
 * made as a new version) or another item of the order's customer. Without
 * `versionNo`, the item's latest version. The item must be approved or live. The line keeps
 * its quantity, price and dates. Its job moves with it while nothing has been done on it.
 */
export const ChangeOrderLineItemInput = Schema.Struct({
  lineId: RowId,
  specNo: ItemNo,
  versionNo: Schema.optionalKey(PositiveInt),
  /**
   * Put the line on the new item's price (its break, else the customer's price list) rather than
   * keep its own. With `prices.edit` the line takes it; without, the line keeps its price and
   * the new one awaits approval (`OrderLinePriceChange`).
   */
  useNewPrice: Schema.optionalKey(Schema.Boolean),
});
export type ChangeOrderLineItemInput = typeof ChangeOrderLineItemInput.Type;

export const PreviewOrderLineItemChangeInput = Schema.Struct({
  lineId: RowId,
  specNo: ItemNo,
  versionNo: Schema.optionalKey(PositiveInt),
});
export type PreviewOrderLineItemChangeInput = typeof PreviewOrderLineItemChangeInput.Type;

/** Open lines on an older version of their item: of one order, one job's line, or one item. */
export const ListOutdatedOrderLinesInput = Schema.Struct({
  orderNo: Schema.optionalKey(PositiveInt),
  woNo: Schema.optionalKey(PositiveInt),
  specNo: Schema.optionalKey(ItemNo),
});
export type ListOutdatedOrderLinesInput = typeof ListOutdatedOrderLinesInput.Type;

export const DecideOrderLinePriceChangeInput = Schema.Struct({
  id: RowId,
  /** True: the line takes the new price. False: it keeps its own. */
  approve: Schema.Boolean,
});
export type DecideOrderLinePriceChangeInput = typeof DecideOrderLinePriceChangeInput.Type;

/**
 * Put open lines (of one order or several) back to their price before the customer price
 * increase they carry, as an exception after the increase took effect. The reason, who and
 * when are kept on each line.
 */
export const RollBackOrderLinePricesInput = Schema.Struct({
  lineIds: Schema.NonEmptyArray(RowId).pipe(Schema.check(Schema.isMaxLength(200))),
  reason: Schema.NonEmptyString,
});
export type RollBackOrderLinePricesInput = typeof RollBackOrderLinePricesInput.Type;

export const PreviewOrderLineAmendmentInput = Schema.Struct({
  lineId: RowId,
  /** Defaults to the line's quantity. */
  quantity: Schema.optionalKey(PositiveInt.check(atMost("quantity"))),
  /** Defaults to the line's due date. */
  dueOn: Schema.optionalKey(IsoDate),
  /** The line is to be cancelled: `otherLines` are the ones that would re-price. */
  cancel: Schema.optionalKey(Schema.Boolean),
});
export type PreviewOrderLineAmendmentInput = typeof PreviewOrderLineAmendmentInput.Type;

/**
 * Amends an open line's quantity, due date or price, with the options staff chose (go-live
 * questionnaire S2). The cost price always follows the new quantity. Recorded on the line's
 * history.
 */
export const AmendOrderLineInput = Schema.Struct({
  lineId: RowId,
  /** Not below the despatched quantity; down to it closes the line. */
  quantity: Schema.optionalKey(PositiveInt.check(atMost("quantity"))),
  dueOn: Schema.optionalKey(IsoDate),
  /**
   * With a new due date, why it moved; `note` says more. Unless the customer asked or the old
   * date was a mistake, the date first promised is kept for on-time shipping.
   */
  dueReason: Schema.optionalKey(OrderDateReason),
  /** With a new due date: the customer has been told of it. */
  customerTold: Schema.optionalKey(Schema.Boolean),
  /**
   * Change the works order's quantity to the new line quantity (default true). Refused when
   * the job has bookings, receipts or material issued: untick it to leave the job as it is.
   * A kit's component jobs and the stock held for it follow the kit job; also refused when a
   * started component job would then make more than the kits need.
   */
  adjustJobQuantity: Schema.optionalKey(Schema.Boolean),
  /** Move the works order's due date, and a kit's component jobs', with the line's (default true). */
  moveJobDue: Schema.optionalKey(Schema.Boolean),
  /**
   * With a new due date, take the line off the planned trip it is on
   * (`OrderLineAmendmentPreview.plannedTrip`), as OrderlineBOX's "ORDER PLANNED - AMEND AND
   * DELETE FROM TRIP?" does; default false, the line stays on its trip. A trip that has left
   * keeps its lines either way. Kept on the line's history.
   */
  removeFromTrip: Schema.optionalKey(Schema.Boolean),
  /** Default `keep`. `set` needs `price`. */
  priceOption: Schema.optionalKey(AmendPriceOption),
  price: Schema.optionalKey(NonNegative.check(atMost("price"))),
  /** Defaults to true with `reprice`, else false. */
  repriceOtherLines: RepriceOtherLines,
  /** Take the new quantity or price although the line is below its minimum order value. */
  acceptBelowMinimum: Schema.optionalKey(Schema.Boolean),
  note: Schema.optionalKey(Schema.String),
  /**
   * PO lines bought for the line (`OrderLineAmendmentPreview.purchaseLines`) to change with it,
   * in the same transaction; any other is left as it is. Changing one needs `purchasing.edit`
   * (`Forbidden`); one with goods received or on a locked PO is refused (`InvalidState`).
   * Left out, a back-to-back line ordered in the line's terms follows a new quantity when
   * nothing has been received on it and its PO is not locked, as OrderlineBOX does.
   */
  purchaseLines: Schema.optionalKey(Schema.Array(PurchaseLineChange)),
  /**
   * With the quantity down to what has shipped, close the line's job too, as cancelling a line
   * does: an unstarted job is cancelled, a started one completed as it stands. `madeStock` says
   * where finished stock it made and didn't ship goes (`ValidationFailed` without it), `boardPo`
   * what happens to board still to come for it (`BoardOnOrder` without it). Default false: the
   * job stays open. Ignored while the line stays open.
   */
  closeJob: Schema.optionalKey(Schema.Boolean),
  boardPo: Schema.optionalKey(CancelLineBoardPo),
  madeStock: Schema.optionalKey(CancelLineMadeStock),
});
export type AmendOrderLineInput = typeof AmendOrderLineInput.Type;

export const SalesOrderChargeInput = Schema.Struct({
  /** What the customer reads; free text, whatever charge item it is. */
  description: Schema.NonEmptyString,
  /** An active `charge_type` code: its income account is what the charge is invoiced to. */
  chargeType: Schema.optionalKey(Code),
  value: Schema.Number.check(within("amount")),
  recurring: Schema.optionalKey(Schema.Boolean),
});
export type SalesOrderChargeInput = typeof SalesOrderChargeInput.Type;

export const SetOrderChargesInput = Schema.Struct({
  orderNo: PositiveInt,
  /**
   * Replaces the charges not yet invoiced; invoiced charges are kept. Charges bill with the
   * order's despatches, so an order with no open line left to despatch (other than make-only
   * lines) only keeps or drops the ones it has: a new or changed charge there is refused
   * (`InvalidState`) and goes on a manual invoice instead.
   */
  charges: Schema.Array(SalesOrderChargeInput),
  /**
   * The ids of the charges not yet invoiced that the edit started from. When given, the save
   * is refused (`InvalidState`) if those changed in the meantime (a despatch invoiced one, or
   * someone else edited them), so a charge is never billed twice or lost.
   */
  basedOn: Schema.optionalKey(Schema.Array(RowId)),
});
export type SetOrderChargesInput = typeof SetOrderChargesInput.Type;

/** At most this many acknowledgements in one batch run. */
export const MAX_ACKNOWLEDGEMENT_BATCH = 100;

/**
 * A batch of acknowledgements (OrderlineBOX's Order Acknowledgements, `PCKp033`): orders in a
 * number range and an order date range, lowest number first, cancelled orders left out. Any
 * bound may be left out but not all. `awaitingOnly` keeps the open orders whose acknowledgement
 * was never sent or changed since it was. More than `MAX_ACKNOWLEDGEMENT_BATCH` orders is
 * refused (`ValidationFailed`): narrow it down. `orderNos` names the orders instead, cancelled
 * ones included.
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

// ---------------------------------------------------------------------------------------
// The group

const OrderWriteError = Schema.Union([
  NeedsConfirming,
  NotFound,
  InvalidState,
  ValidationFailed,
  UnknownReference,
  BelowMinimumOrderValue,
]);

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
    payload: PageOrderLinesInput,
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
    error: Schema.Union([
      NeedsConfirming,
      Forbidden,
      NotFound,
      InvalidState,
      ValidationFailed,
      BelowMinimumOrderValue,
    ]),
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
     * `Forbidden` when the price changes, without `prices.edit`, while a new item's price for the
     * line awaits approval. `BoardOnOrder` when `closeJob` finds board on order for the job and
     * no `boardPo` says what to do with it.
     */
    error: Schema.Union([
      NeedsConfirming,
      Forbidden,
      NotFound,
      InvalidState,
      ValidationFailed,
      BelowMinimumOrderValue,
      BoardOnOrder,
    ]),
  }),
  /**
   * What happens next about an order line due later than promised, and whose job it is (Later
   * than promised, in the At risk panel). An empty step with nobody's name takes them off.
   */
  Rpc.make("setLateOrderStep", {
    payload: {
      salesOrderLineId: RowId,
      nextStep: Schema.String.pipe(Schema.check(Schema.isMaxLength(200))),
      owner: Schema.NullOr(StaffEmail),
    },
    error: NotFound,
  }),
  /** The customer has been told of the date a move left (`OrderDateMove.changeId`). */
  Rpc.make("recordCustomerTold", {
    payload: { changeId: RowId },
    success: Schema.Void,
    error: NotFound,
  }),
  /**
   * Cancels an open line that has shipped nothing. An unstarted job is cancelled with it; a job
   * something was booked, issued or received on is completed as it stands, and finished stock it
   * made is written off or kept as free stock as `madeStock` says (`ValidationFailed` without
   * it). Board still to come for the job is refused with `BoardOnOrder` unless `boardPo` says
   * what to do with it; an item bought in on a back-to-back PO is refused (`InvalidState`)
   * unless `boughtInPo` cancels its PO lines too. Either `cancel` needs `purchasing.edit`
   * (`Forbidden`). A running timer or outside work on the job is refused (`InvalidState`).
   */
  Rpc.make("cancelOrderLine", {
    payload: { lineId: RowId, ...CancelChoices, repriceOtherLines: RepriceOtherLines },
    success: SalesOrderLine,
    error: Schema.Union([Forbidden, NotFound, InvalidState, ValidationFailed, BoardOnOrder]),
  }),
  /**
   * Closes an open line that has shipped in part, with the rest never to ship: what ticking it
   * short on its BOL does, for a line left open then. Its job is closed by the rules of
   * `cancelOrderLine`, with its `madeStock` and `boardPo`. A line with nothing shipped, or with
   * call-offs still to deliver, is refused (`InvalidState`).
   */
  Rpc.make("closeOrderLineShort", {
    payload: CloseOrderLineShortInput,
    success: SalesOrder,
    error: Schema.Union([Forbidden, NotFound, InvalidState, ValidationFailed, BoardOnOrder]),
  }),
  /**
   * Cancels every open line of an order by the rules of `cancelOrderLine`, all or none: a line
   * that can't be cancelled is named in the refusal. Lines already shipped stay as they are.
   */
  Rpc.make("cancelSalesOrder", {
    payload: CancelSalesOrderInput,
    success: SalesOrder,
    error: Schema.Union([Forbidden, NotFound, InvalidState, ValidationFailed, BoardOnOrder]),
  }),
  /**
   * Moves an open order to another customer, while nothing on it has shipped, been drafted to
   * ship or been invoiced. The new customer must be able to order (`enterSalesOrder`), in the
   * same currency, and every item must be theirs or a stock item. Lines at a price on file take
   * the new customer's; one nothing prices keeps its price as a typed one. The acknowledgement
   * counts as never sent, and the order's status links stop working.
   */
  Rpc.make("changeOrderCustomer", {
    payload: ChangeOrderCustomerInput,
    success: SalesOrder,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * The customer's other orders with this PO on them or one of their lines, newest first,
   * cancelled ones left out: a warning that an order may be entered twice.
   */
  Rpc.make("listOrdersWithPo", {
    payload: ListOrdersWithPoInput,
    success: Schema.Array(OrderWithPo),
  }),
  /**
   * The customer paid for the order before it ships. Its BOLs can be made once the payments cover
   * what was asked (`OrderPrepayment.asked`), or one of them says to ship anyway. Refused on
   * a cancelled order (`InvalidState`), a date to come, or shipping anyway with no reason
   * (`ValidationFailed`).
   */
  Rpc.make("recordOrderPayment", {
    payload: RecordOrderPaymentPayload,
    success: SalesOrder,
    error: Schema.Union([NeedsConfirming, NotFound, InvalidState, ValidationFailed]),
  }),
  /** Takes off a payment recorded by mistake; the order's History keeps it. */
  Rpc.make("removeOrderPayment", {
    payload: {
      paymentId: RowId,
      reason: Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(500)),
    },
    success: SalesOrder,
    error: NotFound,
  }),
  /** Puts an order on hold for a price dispute, or with a null reason clears it. */
  Rpc.make("setOrderPriceHold", {
    payload: { orderNo: PositiveInt, reason: PriceHoldReason },
    success: SalesOrder,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Puts an open line that has shipped nothing on another item (`ChangeOrderLineItemInput`).
   * Its job follows when nothing has been booked, issued or received on it: the job sheet then
   * prints the new item, and the job's steps are replaced when the new item's route differs.
   * A started or complete job, a bought-in or kit line, or outside work on the job is refused
   * (`InvalidState`) with what to do instead. `notes` says what to check after.
   */
  Rpc.make("changeOrderLineItem", {
    payload: ChangeOrderLineItemInput,
    success: OrderLineItemChanged,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * What `changeOrderLineItem` would do, without doing it: its refusal if any, what to check
   * after, and the line's price and cost beside the new item's.
   */
  Rpc.make("previewOrderLineItemChange", {
    payload: PreviewOrderLineItemChangeInput,
    success: OrderLineItemChangePreview,
    error: NotFound,
  }),
  /**
   * Open lines whose item has a later approved or live version than the one they are on, with
   * why each one that can't be switched stays (`OutdatedOrderLine`).
   */
  Rpc.make("listOutdatedOrderLines", {
    payload: ListOutdatedOrderLinesInput,
    success: Schema.Array(OutdatedOrderLine),
  }),
  /**
   * Approves a new item's price, or a price below the quoted one, awaiting approval (the line
   * takes it) or rejects it (the line keeps its own). Refused once decided, or when the line is no
   * longer open on that item; a price cut also takes whoever may approve a quote (`Forbidden`).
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
  /** Records that the acknowledgement went to the customer (now, by the caller), cancelled or not. */
  Rpc.make("markOrderAcknowledgementSent", {
    payload: { orderNo: PositiveInt },
    success: OrderAcknowledgement,
    error: NotFound,
  }),
  /** The acknowledgements of a range of orders, or of those named, to print or email in one run. */
  Rpc.make("listOrderAcknowledgements", {
    payload: ListOrderAcknowledgementsInput,
    success: Schema.Array(OrderAcknowledgement),
    error: ValidationFailed,
  }),
  /** Marks a batch of acknowledgements sent at once; all or none. */
  Rpc.make("markOrderAcknowledgementsSent", {
    payload: {
      orderNos: Schema.NonEmptyArray(PositiveInt).pipe(
        Schema.check(Schema.isMaxLength(MAX_ACKNOWLEDGEMENT_BATCH)),
      ),
    },
    success: Schema.Array(OrderAcknowledgement),
    error: NotFound,
  }),
).middleware(Authentication) {}
