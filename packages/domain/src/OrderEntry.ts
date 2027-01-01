import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication, Forbidden } from "./Auth.ts";
import { ItemFlutes } from "./BoardGrades.ts";
import {
  AccountCode,
  atMost,
  Code,
  InvalidState,
  IsoDate,
  limited,
  NonNegative,
  NotFound,
  Paging,
  PositiveInt,
  RowId,
  Sixteenths,
  ValidationFailed,
} from "./Common.ts";
import { ItemGap } from "./ItemGaps.ts";
import { ItemNo } from "./ItemNumber.ts";
import { ItemOrdering } from "./ItemOrdering.ts";
import { LastOrder } from "./LastOrder.ts";
import { PalletPrice } from "./PalletCharge.ts";
import {
  ExchangeRate,
  OrderLineFlagsInput,
  OtherLinePrice,
  PriceReason,
  PriceSource,
  RepriceOtherLines,
  SalesOrder,
  SalesOrderChargeInput,
  SalesOrderEntryType,
} from "./SalesOrder.ts";
import { NeedsConfirming } from "./Surprising.ts";

/**
 * Order entry: one customer order with its lines, call-off schedules and charges, saved as a
 * whole or not at all (docs/sales.md, "Order entry"). Each line is a spec of the customer with
 * its own quantity, price and due date, and raises its own job (go-live questionnaire S1,
 * 2026-12-14). `SalesOrder.ts` holds the order itself and the single-line RPCs.
 */

// ---------------------------------------------------------------------------------------
// What can be ordered

/**
 * A quantity break of an orderable spec, at today's price per piece (not per price unit). In
 * Canadian dollars, as breaks are.
 */
export class OrderItemBreak extends Schema.Class<OrderItemBreak>("OrderItemBreak")({
  quantity: PositiveInt,
  price: Schema.NullOr(NonNegative),
  minOrderValue: Schema.NullOr(NonNegative),
}) {}

/**
 * A one-time charge from the won quote the spec came from, not yet billed on any order.
 * `value` is its price below the first of `amounts`, which give it per quantity break
 * (OrderlineBOX `PCKt001dcp`): order entry offers the amount of the break the line's
 * quantity falls in (`specChargeAt`). In the currency the customer would be ordered in, at
 * today's rate, or in that of the order named in `ListOrderItemsInput`.
 */
export class OrderItemCharge extends Schema.Class<OrderItemCharge>("OrderItemCharge")({
  description: Schema.String,
  /** The charge item for a quote's charge of this kind, whose income account it is billed to. */
  chargeType: Schema.NullOr(Schema.String),
  value: NonNegative,
  amounts: Schema.Array(Schema.Struct({ quantity: PositiveInt, amount: NonNegative })),
}) {}

/**
 * Something a customer can order: the newest approved or live version of one of their specs
 * or of the house account's (stock items, which any customer can order); only those can be
 * ordered (go-live questionnaire Q5). Its part exists from the first order.
 */
export class OrderItem extends Schema.Class<OrderItem>("OrderItem")({
  specNo: ItemNo,
  versionNo: PositiveInt,
  /** The spec's newest version; higher than `versionNo` while a newer one is not approved. */
  latestVersion: PositiveInt,
  /** Null until the version is first ordered. */
  partId: Schema.NullOr(RowId),
  partNo: Schema.String,
  status: Schema.Literals(["approved", "live"]),
  description: Schema.String,
  customerRef: Schema.String,
  length16ths: Sixteenths,
  width16ths: Sixteenths,
  depth16ths: Sixteenths,
  priceUnitCode: Code,
  /** Bought from a supplier: its line raises no job. */
  boughtIn: Schema.Boolean,
  /** A kit: its line raises a job for the kit and one for each component to make. */
  kit: Schema.Boolean,
  /** What its job sheet and board need and the item has no record of: warned of on the line. */
  gaps: Schema.Array(ItemGap),
  /** A stock item: RL's own generic box, an item of the house account, not the customer's. */
  stockItem: Schema.Boolean,
  /** Where the spec is usually delivered; null for a stock item. */
  deliveryAddressId: Schema.NullOr(RowId),
  /** When this customer last ordered the item, any version of it. */
  lastOrderedOn: Schema.NullOr(IsoDate),
  /** The least of it an order takes, how often it is ordered and its lead time. */
  ordering: ItemOrdering,
  /** Finished stock not held for a job. */
  freeStockQty: Schema.Number,
  /** The style's flute and the board's, which should be the same (`fluteMismatch`). */
  flutes: ItemFlutes,
  breaks: Schema.Array(OrderItemBreak),
  quoteCharges: Schema.Array(OrderItemCharge),
}) {}

export const ListOrderItemsInput = Schema.Struct({
  customerCode: AccountCode,
  /** Spec or part number, customer reference, customer part number or description. */
  search: Schema.optionalKey(Schema.String),
  /** Only this spec. */
  specNo: Schema.optionalKey(ItemNo),
  /** The saved order the item is for: its quoted charges come in that order's currency. */
  orderNo: Schema.optionalKey(PositiveInt),
  ...Paging,
});
export type ListOrderItemsInput = typeof ListOrderItemsInput.Type;

// ---------------------------------------------------------------------------------------
// Pricing a line before it is saved

/** One price on file for a line: a quoted break of the spec, or a band of a price list. */
export class LinePriceOption extends Schema.Class<LinePriceOption>("LinePriceOption")({
  source: PriceSource,
  price: NonNegative,
  /** The break's quantity, or where the band starts. */
  fromQuantity: NonNegative,
  /** Set when the band is from a deliver-to price list: that delivery address. */
  deliverTo: Schema.NullOr(Schema.Struct({ id: RowId, number: Schema.Int, name: Schema.String })),
  /** What the item's first order paid, on a list nobody has set since (`CustomerPrice`). */
  firstOrderPrice: Schema.Boolean,
  /** The customer price increase the price includes, and the price before it. */
  increase: Schema.NullOr(
    Schema.Struct({ id: RowId, name: Schema.String, priceBefore: Schema.Number }),
  ),
  /** An approved increase not in effect on the order date: what ships from then on is billed. */
  toCome: Schema.NullOr(Schema.Struct({ price: Schema.Number, from: IsoDate })),
}) {}

/** Something that went wrong with the item before: a complaint, goods sent back, a redo job. */
export const ItemProblem = Schema.Struct({
  kind: Schema.Literals(["complaint", "return", "redo"]),
  /** The complaint, return or job number. */
  no: RowId,
  on: IsoDate,
  /** Why, in words. */
  reason: Schema.String,
});
export type ItemProblem = typeof ItemProblem.Type;

/** The most problems listed; `ItemHistory.problemCount` counts them all. */
export const ITEM_PROBLEMS_SHOWN = 5;

export const LastJobNote = Schema.Struct({ woNo: RowId, note: Schema.String });
export type LastJobNote = typeof LastJobNote.Type;

/** What to know before taking an item again, any version of it, for the customer ordering it. */
export const ItemHistory = Schema.Struct({
  problemCount: Schema.Int,
  /** Newest first, at most `ITEM_PROBLEMS_SHOWN`. */
  problems: Schema.Array(ItemProblem),
  /** The notes on its last job with any, such as a correction to make next time; null for none. */
  lastJobNote: Schema.NullOr(LastJobNote),
});
export type ItemHistory = typeof ItemHistory.Type;

/**
 * What a line would cost the customer. The spec's quoted break for exactly the quantity comes
 * first, then the customer's price bands, the delivery address's own before the default ones
 * (go-live questionnaire Q2 and S6). Both as they stand on the order date, and for everything the
 * order takes of the item (`orderQuantity`), unless the line's own quantity is cheaper. A quantity
 * neither prices takes the nearest: the break below it, else the first break or band above it.
 */
export class OrderLinePreview extends Schema.Class<OrderLinePreview>("OrderLinePreview")({
  specNo: ItemNo,
  versionNo: PositiveInt,
  quantity: Schema.Number,
  /** How many of the item the order takes on all its lines, this one included. */
  orderQuantity: Schema.Number,
  /** Lines already on the order for the item that `repriceOtherLines` would re-price. */
  otherLines: Schema.Array(OtherLinePrice),
  priceUnitCode: Code,
  /**
   * The currency the line is priced in: the order's, else the customer's. Prices and values
   * here are in it; a Canadian dollar break or band is converted at `exchangeRate`.
   */
  currencyCode: Code,
  exchangeRate: ExchangeRate,
  /** The part has no price list yet, so only the spec's breaks price it. */
  firstOrder: Schema.Boolean,
  /**
   * The price the line takes unless another is given; null only when the item has no price on
   * file, so one must be typed. Its `fromQuantity` is above `orderQuantity` when that is below the
   * first break: staff are told to check it.
   */
  proposed: Schema.NullOr(LinePriceOption),
  /** Every price on file that covers the quantity or `orderQuantity`, the proposed one first. */
  options: Schema.Array(LinePriceOption),
  /** The price asked about, else the proposed one. */
  price: Schema.NullOr(Schema.Number),
  lineValue: Schema.NullOr(Schema.Number),
  /** What `orderQuantity` comes to at `price`: what `minimum` is held against. */
  orderQuantityValue: Schema.NullOr(Schema.Number),
  /** The minimum order value of the break `orderQuantity` falls in, when it has one. */
  minimum: Schema.NullOr(
    Schema.Struct({ breakQuantity: Schema.Number, minOrderValue: Schema.Number }),
  ),
  belowMinimum: Schema.Boolean,
  /**
   * `price` is typed below the one on file: the line then needs a `priceReason`. `needsApproval`
   * says why an approver must agree first; null when the line takes the price at once. Its margin
   * is only shown with `margins.view`.
   */
  priceCut: Schema.NullOr(
    Schema.Struct({ from: Schema.Number, needsApproval: Schema.NullOr(Schema.String) }),
  ),
  /** `lineValue` is under what that many cost to make; null when not costed (or not seen). */
  belowCost: Schema.NullOr(Schema.Boolean),
  /** What the line would charge per pallet unless another is given, from `palletPriceFrom`. */
  palletPrice: PalletPrice,
  /**
   * Where `palletPrice` is from: the item (converted at `exchangeRate` when the line is in US
   * dollars), or the standard US$ pallet price (quoting settings `usdPalletPrice`).
   */
  palletPriceFrom: Schema.Literals(["item", "usd_standard"]),
  /** The item's own price per pallet, in Canadian dollars. */
  palletPriceCad: PalletPrice,
  /** Pieces per pallet; null when the item has none, so its pallets can't be counted. */
  palletQty: Schema.NullOr(Schema.Number),
  /**
   * The customer's last order of the item (any version) on or before the order date, with
   * the increases since; null when they have never ordered it.
   */
  lastOrder: Schema.NullOr(LastOrder),
  itemHistory: ItemHistory,
}) {}

export const PreviewOrderLineInput = Schema.Struct({
  specNo: ItemNo,
  versionNo: PositiveInt,
  /** Whose prices and last order: defaults to the spec's customer; give it for a stock item. */
  customerCode: Schema.optionalKey(AccountCode),
  quantity: PositiveInt.check(atMost("quantity")),
  /**
   * How many of the item the other lines being entered with it take, so they share a break. Lines
   * already on `orderNo` are counted without being given.
   */
  otherQuantity: Schema.optionalKey(NonNegative),
  /** Value the line at this price instead of the proposed one. */
  price: Schema.optionalKey(NonNegative.check(atMost("price"))),
  /** The line's delivery address, the order's unless it has its own; null or omitted for the account's own address. */
  deliveryAddressId: Schema.optionalKey(Schema.NullOr(RowId)),
  /** Defaults to today. */
  orderDate: Schema.optionalKey(IsoDate),
  /** The order the line is added to: priced in its currency at its rate. */
  orderNo: Schema.optionalKey(PositiveInt),
});
export type PreviewOrderLineInput = typeof PreviewOrderLineInput.Type;

// ---------------------------------------------------------------------------------------
// Entering the order

export const NewCallOffInput = Schema.Struct({
  dueOn: IsoDate,
  quantity: PositiveInt.check(atMost("quantity")),
  reference: Schema.optionalKey(Schema.String),
});
export type NewCallOffInput = typeof NewCallOffInput.Type;

export const NewOrderLineInput = Schema.Struct({
  specNo: ItemNo,
  /** Defaults to the latest version. */
  versionNo: Schema.optionalKey(PositiveInt),
  quantity: PositiveInt.check(atMost("quantity")),
  /**
   * The price staff saw and accepted. One that is on file for the line keeps its source and
   * any price increase it carries; any other is the line's own. Omit to take the proposed
   * price. Never changes the customer's price list (go-live questionnaire Q3).
   */
  price: Schema.optionalKey(NonNegative.check(atMost("price"))),
  priceReason: PriceReason,
  /**
   * Take the price before the customer price increase it carries, as an exception, with the
   * reason kept on the line (as `rollBackOrderLinePrices` does afterwards).
   */
  rollBackReason: Schema.optionalKey(Schema.NonEmptyString),
  /**
   * The price per pallet, in the order's currency; null for no pallet charge. Omit to take the
   * item's, converted at the order's rate. Needs `prices.edit`; the item keeps its own.
   */
  palletPrice: Schema.optionalKey(limited(PalletPrice, "price")),
  /** Take the line although its value is below the break's minimum order value. */
  acceptBelowMinimum: Schema.optionalKey(Schema.Boolean),
  /** Defaults to sales_and_works; a bought-in spec always becomes `bought_in`. */
  orderType: Schema.optionalKey(SalesOrderEntryType),
  dueOn: IsoDate,
  /** Defaults to the due date unless sales only. */
  planOn: Schema.optionalKey(IsoDate),
  /** Defaults to the order's. */
  customerPo: Schema.optionalKey(Schema.String),
  deliveryRef: Schema.optionalKey(Schema.String),
  /**
   * Where this line goes when not where the order goes: one of the customer's delivery
   * addresses, or null for the account's own. Omitted, or the order's own, the line follows the
   * order. Priced as delivered there, and despatched on a BOL of its own.
   */
  deliveryAddressId: Schema.optionalKey(Schema.NullOr(RowId)),
  /** Defaults to the spec's description. */
  description: Schema.optionalKey(Schema.String),
  /** A kit: hold free component stock for it before raising component jobs (default true). */
  useComponentStock: Schema.optionalKey(Schema.Boolean),
  /**
   * When the job's board is wanted (OrderlineBOX "Board Required Date"): Board to order's
   * required-by date and the due date of a board PO raised for it. Defaults to the order's;
   * with neither, the job's first planned step, else its due date.
   */
  boardRequiredOn: Schema.optionalKey(IsoDate),
  /**
   * Raise the job's board PO with the order (OrderlineBOX's Create Order board section), as
   * Board to order proposes it: the spec's board supplier (else the cheapest), the sheets the
   * job needs and that supplier's price. Needs `purchasing.edit`. A job that needs no mill
   * board (bought in, stock board, a kit, sales only) raises none.
   */
  orderBoard: Schema.optionalKey(Schema.Boolean),
  /**
   * Send the job to whoever decides where its board comes from (`BoardDecision.ts`) instead
   * of ordering it now; not with `orderBoard`. A kit sends its components' jobs. A job that
   * takes no mill board sends none.
   */
  sendForBoardDecision: Schema.optionalKey(Schema.Boolean),
  /**
   * A bought-in line: raise its back-to-back supplier PO with the order (OrderlineBOX
   * PCKt001ebp), from `supplierCode` (default: the cheapest supplier with a price on file) at
   * `price` (default: that supplier's price). Needs `purchasing.edit`.
   */
  buy: Schema.optionalKey(
    Schema.Struct({
      supplierCode: Schema.optionalKey(AccountCode),
      price: Schema.optionalKey(NonNegative.check(atMost("price"))),
    }),
  ),
  ...OrderLineFlagsInput,
  /** Planned instalments; together no more than the line's quantity. */
  callOffs: Schema.optionalKey(Schema.Array(NewCallOffInput).check(Schema.isMaxLength(200))),
});
export type NewOrderLineInput = typeof NewOrderLineInput.Type;

/** An order holds at most 99 lines. */
const NewOrderLines = Schema.NonEmptyArray(NewOrderLineInput).pipe(
  Schema.check(Schema.isMaxLength(99)),
);

export const EnterSalesOrderInput = Schema.Struct({
  customerCode: AccountCode,
  customerPo: Schema.optionalKey(Schema.String),
  /** Defaults to today. */
  orderDate: Schema.optionalKey(IsoDate),
  /** Null or omitted: the account's own address. */
  deliveryAddressId: Schema.optionalKey(Schema.NullOr(RowId)),
  specialInstructions: Schema.optionalKey(Schema.String),
  /** The customer's contact who placed it. */
  contactId: Schema.optionalKey(Schema.NullOr(RowId)),
  /** The board required date of every line that names none (OrderlineBOX's header field). */
  boardRequiredOn: Schema.optionalKey(IsoDate),
  lines: NewOrderLines,
  charges: Schema.optionalKey(Schema.Array(SalesOrderChargeInput)),
});
export type EnterSalesOrderInput = typeof EnterSalesOrderInput.Type;

export const AddSalesOrderLinesInput = Schema.Struct({
  orderNo: PositiveInt,
  lines: NewOrderLines,
  repriceOtherLines: RepriceOtherLines,
  /** Added to the charges already on the order. */
  charges: Schema.optionalKey(Schema.Array(SalesOrderChargeInput)),
});
export type AddSalesOrderLinesInput = typeof AddSalesOrderLinesInput.Type;

/** One line stopped the order; nothing was saved. `reason` is the error the line met. */
export class OrderLineRefused extends Schema.TaggedError<OrderLineRefused>()("OrderLineRefused", {
  /** Its place in `lines`, from 1. */
  line: PositiveInt,
  reason: Schema.Literals([
    "NotFound",
    "InvalidState",
    "ValidationFailed",
    "UnknownReference",
    "BelowMinimumOrderValue",
  ]),
  message: Schema.String,
}) {}

/** `Forbidden` when a line rolls a price increase back without `prices.edit`. */
const OrderEntryError = Schema.Union([
  NeedsConfirming,
  Forbidden,
  NotFound,
  InvalidState,
  ValidationFailed,
  OrderLineRefused,
]);

export class OrderEntryRpcs extends RpcGroup.make(
  /** The customer's orderable specs, most recently ordered first. */
  Rpc.make("listOrderItems", {
    payload: ListOrderItemsInput,
    success: Schema.Array(OrderItem),
  }),
  Rpc.make("previewOrderLine", {
    payload: PreviewOrderLineInput,
    success: OrderLinePreview,
    error: NotFound,
  }),
  /** A new order with all its lines, their jobs, call-off schedules and charges. */
  Rpc.make("enterSalesOrder", {
    payload: EnterSalesOrderInput,
    success: SalesOrder,
    error: OrderEntryError,
  }),
  /** More lines on an open order, priced and raised as for a new one. */
  Rpc.make("addSalesOrderLines", {
    payload: AddSalesOrderLinesInput,
    success: SalesOrder,
    error: OrderEntryError,
  }),
).middleware(Authentication) {}
