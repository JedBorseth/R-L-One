import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { AttachmentDrawing } from "./Attachment.ts";
import { Authentication } from "./Auth.ts";
import { BoardCombination } from "./BoardCombination.ts";
import { CollectionStatus } from "./CollectionTrip.ts";
import {
  AccountCode,
  atMost,
  Code,
  InvalidState,
  IsoDate,
  ListPage,
  ListSort,
  NonNegative,
  NonNegativeInt,
  NotFound,
  Opened,
  PageRequest,
  Paging,
  Positive,
  PositiveInt,
  PrintedAddress,
  RowId,
  Sixteenths,
  UnknownReference,
  ValidationFailed,
} from "./Common.ts";
import { PostCodeColour } from "./Freight.ts";
import { ItemNo } from "./ItemNumber.ts";
import { purchaseOrderCategories, purchaseOrderTypes } from "./literals.ts";
import { SpecPartition } from "./PartitionPieces.ts";
import { NeedsConfirming } from "./Surprising.ts";
import { DieType, InUseCondition, ToolingColours, ToolingKind, ToolingNumber } from "./Tooling.ts";

/**
 * Purchasing: purchase orders of five types (sundry, board, stocked product, back-to-back,
 * tooling),
 * their lines with the open / part received / complete states, and goods receipts (GRNs).
 */

/** The currency RL Packaging keeps its books in; other POs can carry an exchange rate. */
export const HOME_CURRENCY = "CAD";

/** A currency prices are in, and CAD per one unit of it; null when there is no rate. */
export interface PriceCurrency {
  readonly currencyCode: string;
  readonly exchangeRate: number | null;
}
export const HOME_PRICE_CURRENCY: PriceCurrency = { currencyCode: HOME_CURRENCY, exchangeRate: 1 };

/** A price in one currency as it is in another, unrounded; null without a rate for either. */
export const convertPrice = (
  price: number,
  from: PriceCurrency,
  to: PriceCurrency,
): number | null => {
  if (from.currencyCode === to.currencyCode) return price;
  return from.exchangeRate && to.exchangeRate
    ? (price * from.exchangeRate) / to.exchangeRate
    : null;
};
/** Purchase order prices are kept to 4 decimals. */
export const roundPrice = (price: number) => Math.round(price * 10_000) / 10_000;

/** Sets the PO number series: board 70xxx, sundry 50xxx, the two bought-in types 40xxx. */
export const PurchaseOrderType = Schema.Literals(purchaseOrderTypes);
export type PurchaseOrderType = typeof PurchaseOrderType.Type;

export const PurchaseOrderCategory = Schema.Literals(purchaseOrderCategories);
export type PurchaseOrderCategory = typeof PurchaseOrderCategory.Type;

/** `complete` once every line is complete or cancelled; `cancelled` when all are cancelled. */
export const PurchaseOrderStatus = Schema.Literals(["open", "complete", "cancelled"]);
export type PurchaseOrderStatus = typeof PurchaseOrderStatus.Type;

export const PurchaseOrderLineStatus = Schema.Literals([
  "open",
  "part_received",
  "complete",
  "cancelled",
]);
export type PurchaseOrderLineStatus = typeof PurchaseOrderLineStatus.Type;

/**
 * `per_unit`: quantity / unit per-value x price. `per_msf` (board): per 1000 ft² of sheet.
 * `per_ton` (chipboard rolls): the quantity is pounds, priced per ton of 2,000 lb.
 */
export const PurchasePriceBasis = Schema.Literals(["per_unit", "per_msf", "per_ton"]);
export type PurchasePriceBasis = typeof PurchasePriceBasis.Type;

/**
 * Where the supplier delivers: our works, the customer's delivery address (back-to-back), or
 * `blank`, no address printed on the PO (OrderlineBOX `podeladdress` B), for a delivery
 * arranged with the supplier some other way.
 */
export const PurchaseDeliverTo = Schema.Literals(["company", "customer", "blank"]);
export type PurchaseDeliverTo = typeof PurchaseDeliverTo.Type;

/**
 * How far, in percent of the ordered quantity, a delivery may differ from a PO line before
 * goods-in treats it as a problem (owner, go-live questionnaire U14 and U9, 2026-12-14).
 * Over: up to this much over the ordered quantity is received after a warning; more is
 * refused (`OverReceiptRefused`), except on roll lines (`refusesBeyondOverReceiptTolerance`).
 * Short: a line closed more than this short is flagged to ask the supplier to send the rest.
 * Each supplier sets its own (`Supplier.boardTolerancePct`, the PO's `receiptTolerancePct`);
 * this is the default, and what the helpers below use when given none.
 */
export const RECEIPT_TOLERANCE_PCT = 10;

/**
 * Whether a line priced this way is refused beyond the tolerance over. Chipboard
 * rolls (`per_ton`) are bought by weight and arrive whole, so a full roll often lands well
 * over the order: beyond the tolerance they take the same confirmation as any over-receipt
 * and are flagged, never refused (docs/departures.md, "Whole rolls can be received
 * over the PO tolerance").
 */
export const refusesBeyondOverReceiptTolerance = (priceBasis: PurchasePriceBasis) =>
  priceBasis !== "per_ton";

/** Below this, a difference in quantity is rounding (quantities are kept to 2 decimals). */
const QUANTITY_EPSILON = 0.005;

/** The most a line of this ordered quantity may receive in total. */
export const maxReceivableQty = (ordered: number, tolerancePct = RECEIPT_TOLERANCE_PCT) =>
  Math.round(ordered * (100 + tolerancePct)) / 100;

/** True when `received` in total is above what was ordered. */
export const isOverReceived = (ordered: number, received: number) =>
  received > ordered + QUANTITY_EPSILON;

/** True when `received` in total is beyond the tolerance over what was ordered. */
export const isBeyondOverReceiptTolerance = (
  ordered: number,
  received: number,
  tolerancePct = RECEIPT_TOLERANCE_PCT,
) => received > maxReceivableQty(ordered, tolerancePct) + QUANTITY_EPSILON;

/** True when a line closed at `received` is more than the tolerance short. */
export const isShortBeyondTolerance = (
  ordered: number,
  received: number,
  tolerancePct = RECEIPT_TOLERANCE_PCT,
) => received < Math.round(ordered * (100 - tolerancePct)) / 100 - QUANTITY_EPSILON;

/**
 * Why a PO line needs following up with the supplier: goods arrived damaged, more arrived
 * than was ordered, or the line was closed more than the tolerance short. `returned`: goods sent
 * back to the supplier (`returnToSupplier`), for credit. `wrong_goods`: board that came as another
 * size or grade than was ordered. `billed_not_received`: a supplier invoice bills goods that have
 * not come; it goes by itself once they do.
 */
export const PurchaseFollowUpReason = Schema.Literals([
  "damaged",
  "over_received",
  "short",
  "returned",
  "wrong_goods",
  "billed_not_received",
]);
export type PurchaseFollowUpReason = typeof PurchaseFollowUpReason.Type;

/**
 * What to ask the supplier: damaged, over-received, returned and wrong goods for credit, short
 * the rest.
 */
export const PurchaseFollowUpAction = Schema.Literals(["ask_for_credit", "ask_to_send_rest"]);
export type PurchaseFollowUpAction = typeof PurchaseFollowUpAction.Type;

export const followUpActionOf = (reason: PurchaseFollowUpReason): PurchaseFollowUpAction =>
  reason === "short" ? "ask_to_send_rest" : "ask_for_credit";

/** Something to take up with the supplier about one PO line, open until staff clear it. */
export class PurchaseFollowUp extends Schema.Class<PurchaseFollowUp>("PurchaseFollowUp")({
  id: RowId,
  poNo: PositiveInt,
  poLineId: RowId,
  lineNo: PositiveInt,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  partNo: Schema.NullOr(Schema.String),
  description: Schema.String,
  unitCode: Schema.String,
  /** Roll lines: quantities are pounds. */
  priceBasis: PurchasePriceBasis,
  /** The receipt that raised it; `null` when the line was closed from the order. */
  grnNo: Schema.NullOr(PositiveInt),
  /** The line of that receipt, to accept its sheets by (`acceptReceivedBoard`). */
  grnLineId: Schema.NullOr(RowId),
  /**
   * Sheets of the receipt line still set aside as not what was ordered: they count for no job
   * until somebody accepts them. 0 for every other follow-up.
   */
  setAsideSheets: Schema.Number,
  reason: PurchaseFollowUpReason,
  action: PurchaseFollowUpAction,
  /** Damaged, over the ordered quantity, or still to come. */
  quantity: Schema.Number,
  /**
   * What the supplier billed for goods returned (`SupplierReturn.billedOn`) or not received, to
   * credit; `null` for any other follow-up, one for goods not billed, and without `costs.view`.
   */
  creditValue: Schema.NullOr(Schema.Number),
  note: Schema.String,
  raisedAt: Schema.Date,
  raisedBy: Schema.NullOr(Schema.String),
  clearedAt: Schema.NullOr(Schema.Date),
  /** Name of the member of staff who cleared it. */
  clearedBy: Schema.NullOr(Schema.String),
  clearNote: Schema.String,
}) {}

/**
 * A receipt would take a line beyond its supplier's tolerance over its ordered quantity. Never
 * raised for roll lines (`refusesBeyondOverReceiptTolerance`).
 */
export class OverReceiptRefused extends Schema.TaggedError<OverReceiptRefused>()(
  "OverReceiptRefused",
  {
    poLineId: RowId,
    lineNo: PositiveInt,
    ordered: Schema.Number,
    /** Received before this receipt. */
    alreadyReceived: Schema.Number,
    receiving: Schema.Number,
    /** The most the line may receive in total. */
    maxQuantity: Schema.Number,
    tolerancePct: Schema.Number,
    message: Schema.String,
  },
) {}

/** A tooling PO line's current, approved CAD or artwork (Trello card 114). */
export class PurchaseOrderLineDrawing extends Schema.Class<PurchaseOrderLineDrawing>(
  "PurchaseOrderLineDrawing",
)({
  attachmentId: RowId,
  drawing: AttachmentDrawing,
  fileName: Schema.String,
  revision: Schema.String,
  approvedAt: Schema.Date,
  approvedBy: Schema.NullOr(Schema.String),
}) {}

/**
 * What a tooling PO line buys (Trello card 69): a steel die or a set of print plates, new or a
 * replacement or spare for one in the register. Receiving it creates or updates the register
 * record and names it on the line's items (docs/departures.md, "Dies and plates have their
 * own PO").
 */
export class PurchaseOrderLineTooling extends Schema.Class<PurchaseOrderLineTooling>(
  "PurchaseOrderLineTooling",
)({
  kind: ToolingKind,
  /** The register record: picked for a replacement or spare, else the one receipt made. */
  toolingId: Schema.NullOr(RowId),
  /** The record's number, else the new tool's number as typed ("" until it is known). */
  number: Schema.String,
  /**
   * The line sends the tool (`toolingId`) out for repair (Trello card 105) rather than buying a
   * new one, a replacement or a spare. Receiving it clears the tool's repair flag.
   */
  repair: Schema.Boolean,
  /** Dies only. */
  dieType: Schema.NullOr(DieType),
  /** The die type's name, e.g. "66\" Rotary" (Setup > Die types); null without a type. */
  dieTypeName: Schema.NullOr(Schema.String),
  /** Plates only: the ink colours. */
  colours: Schema.Array(Schema.String),
  /** The items the tool is for. */
  specNos: Schema.Array(ItemNo),
  /** The tooling-to-order proposals the line fills. */
  needIds: Schema.Array(RowId),
  /**
   * What the customers are charged for the tooling the line buys: the die or plate charges on
   * the quotes behind those proposals, in the home currency. `null` when the line fills none,
   * and for staff without `costs.view`.
   */
  charge: Schema.NullOr(Schema.Number),
  /** Dies: blanks cut per sheet; 0 when not given (Trello card 114). */
  numberUp: NonNegativeInt,
  /** Dies: the die size; plates: the print size. Sixteenths, 0 when not given. */
  width16ths: Sixteenths,
  length16ths: Sixteenths,
  /** Dies: the press sheet the die runs on; 0 when not given. */
  sheetWidth16ths: Sixteenths,
  sheetLength16ths: Sixteenths,
  /** Dies: the board grade and flute, e.g. "32ECT C"; "" when not given. */
  board: Schema.String,
  /**
   * The CAD (die) or artwork (plates) that goes to the maker with the line: the PO's current,
   * approved drawing for this line (or for the whole PO). Null when it has none: a die or plate
   * PO should not go out without one.
   */
  drawing: Schema.NullOr(PurchaseOrderLineDrawing),
  /** Where the tool `toolingId` names is kept now; null for a new tool. */
  toolLocation: Schema.NullOr(Schema.String),
  /**
   * What the receiver found: whether the die or plates match the CAD or artwork; null until it
   * was received.
   */
  matches: Schema.NullOr(Schema.Boolean),
  /** What did not match, as the receiver wrote it. */
  checkNote: Schema.String,
}) {}

/** A tooling PO line's die or plate. Item numbers are given without a version. */
export const ToolingLineInput = Schema.Struct({
  kind: ToolingKind,
  /** A replacement or spare: the register record it replaces or doubles. */
  toolingId: Schema.optionalKey(Schema.NullOr(RowId)),
  /**
   * A repair of the tool `toolingId` names, not a new one (Trello card 105). Omitted when a line
   * is changed, the line keeps what it was.
   */
  repair: Schema.optionalKey(Schema.Boolean),
  /**
   * A new tool's number; blank while the maker has not given one. Ignored with `toolingId`. A die
   * added with none for a need takes the number its item has, when no die in use has it.
   */
  number: Schema.optionalKey(Schema.String.pipe(Schema.check(Schema.isMaxLength(30)))),
  dieType: Schema.optionalKey(Schema.NullOr(DieType)),
  colours: Schema.optionalKey(ToolingColours),
  specNos: Schema.optionalKey(Schema.Array(ItemNo).pipe(Schema.check(Schema.isMaxLength(50)))),
  /** Tooling-to-order proposals the line fills (`listToolingNeeds`). */
  needIds: Schema.optionalKey(Schema.Array(RowId).pipe(Schema.check(Schema.isMaxLength(50)))),
  /**
   * What the maker needs to know (Trello card 114). Left out when a line is added, each is
   * filled in from its first item where the item has it (dies only); left out when a line is
   * changed, it keeps what it was.
   */
  numberUp: Schema.optionalKey(NonNegativeInt.check(atMost("few"))),
  width16ths: Schema.optionalKey(Sixteenths.check(atMost("sixteenths"))),
  length16ths: Schema.optionalKey(Sixteenths.check(atMost("sixteenths"))),
  sheetWidth16ths: Schema.optionalKey(Sixteenths.check(atMost("sixteenths"))),
  sheetLength16ths: Schema.optionalKey(Sixteenths.check(atMost("sixteenths"))),
  board: Schema.optionalKey(Schema.String.pipe(Schema.check(Schema.isMaxLength(60)))),
});
export type ToolingLineInput = typeof ToolingLineInput.Type;

/**
 * What the receiver checks when a die or plate set arrives (Trello card 114). A new tool or a
 * replacement needs its number (when the line has none) and where it is kept; a repair only the
 * check and its condition. A tool that does not match its CAD or artwork is still received, and
 * flagged as needing repair with the note, so jobs that need it show a warning.
 */
export const ToolingReceiptInput = Schema.Struct({
  /** The die or plate number as marked on it; replaces the line's when given. */
  number: Schema.optionalKey(ToolingNumber),
  /** The shelf it goes on, e.g. "Shelf 12 B". Required unless the line is a repair. */
  location: Schema.optionalKey(Schema.String.pipe(Schema.check(Schema.isMaxLength(60)))),
  /** Matches the CAD (die) or artwork (plates). */
  matches: Schema.Boolean,
  /** What does not match, or anything else to keep with it. */
  note: Schema.optionalKey(Schema.String.pipe(Schema.check(Schema.isMaxLength(500)))),
  /** Defaults to good. */
  condition: Schema.optionalKey(InUseCondition),
});
export type ToolingReceiptInput = typeof ToolingReceiptInput.Type;

const purchaseOrderLineFields = {
  id: RowId,
  poNo: PositiveInt,
  lineNo: PositiveInt,
  /** `null`: a non-stocked sundry line. */
  partId: Schema.NullOr(RowId),
  partNo: Schema.NullOr(Schema.String),
  description: Schema.String,
  quantity: Schema.Number,
  unitCode: Schema.String,
  /**
   * Subcontract lines for a step before the job is cut (`RaiseOutworkOrderInput.inSheets`): the
   * quantity counts sheets, whatever unit the work is priced in.
   */
  inSheets: Schema.optionalKey(Schema.Boolean),
  /** A supplier price: `null` for staff without `costs.view`. */
  price: Schema.NullOr(Schema.Number),
  priceBasis: PurchasePriceBasis,
  sheetFt2: Schema.NullOr(Schema.Number),
  /** Roll lines: the roll part's width (inches) and basis weight (lb per MSF). */
  rollWidthIn: Schema.NullOr(Schema.Number),
  lbPerMsf: Schema.NullOr(Schema.Number),
  discountPct: Schema.Number,
  dueOn: Schema.NullOr(IsoDate),
  /**
   * The day it is expected, as Expected deliveries gives it: the ETA the supplier last gave, else
   * the day our collection trip fetches it, else `dueOn`.
   */
  expectedOn: Schema.NullOr(IsoDate),
  /**
   * On an order read whole, board still to come for a job that waits for it: the day the job's
   * first step still to do is planned (`arrivesAfterRun` with `expectedOn`: it comes too late).
   * Null or absent on every other line.
   */
  runsOn: Schema.optionalKey(Schema.NullOr(IsoDate)),
  worksOrderNo: Schema.NullOr(Schema.Int),
  salesOrderLineId: Schema.NullOr(RowId),
  /** Subcontract lines (Outwork.ts): the job step the line pays for, and its sequence. */
  jobOperationId: Schema.NullOr(RowId),
  jobOperationSeq: Schema.NullOr(Schema.Int),
  /** Outwork: what was sent out to the supplier, net of corrections. */
  sentQty: Schema.Number,
  receivedQty: Schema.Number,
  /** Quantity still to come; 0 once the line is complete or cancelled. */
  outstandingQty: Schema.Number,
  status: PurchaseOrderLineStatus,
  completedAt: Schema.NullOr(Schema.Date),
  /** Line value after discount; `null` for staff without `costs.view`. */
  value: Schema.NullOr(Schema.Number),
  /**
   * Price and value in the home currency at the PO's exchange rate; `null` when the PO has no
   * rate (a home-currency PO, or a rate not entered) or for staff without `costs.view`.
   */
  localPrice: Schema.NullOr(Schema.Number),
  localValue: Schema.NullOr(Schema.Number),
  /** Sundry lines: accounting codes the cost is charged to (free text, blank for none). */
  expenseDepartment: Schema.String,
  expenseCostCentre: Schema.String,
  expenseNominal: Schema.String,
  /** Bought-in lines: how many come in a pack, and the supplier's own part reference. */
  packSize: Schema.NullOr(Schema.Number),
  supplierRef: Schema.String,
  /**
   * How many of the line's item go on a pallet, as its item says: what it comes in on unless the
   * receiver says otherwise. Null when the line buys no item with a pallet quantity.
   */
  palletQty: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  /**
   * Board lines: the linerboard combination the mill is to make the sheets from, printed on the
   * PO. The item's own when the line is for a job whose item has one for this grade, else the
   * board grade's; null when neither has one, and on every other line.
   */
  boardCombination: Schema.NullOr(BoardCombination),
  /**
   * Board lines for a job: the item's mill scores across the sheet, in sixteenths (as
   * `Spec.millScores16ths`), kept on the line when it was raised; empty when the item has
   * none, and on every other line.
   */
  millScores16ths: Schema.Array(Schema.Int),
  /**
   * Whether the sheets are ordered with those mill scores (OrderlineBOX's "Scores?" tick on
   * the board order); true by default. The PO prints the scores only when it is; a line
   * without them prints "No mill scores". Means nothing when `millScores16ths` is empty.
   */
  withMillScores: Schema.Boolean,
  /** Tooling lines: the die or plates bought; null on every other line. */
  tooling: Schema.NullOr(PurchaseOrderLineTooling),
  /**
   * Board sheet lines: the customer's item the sheets are for (its order line's, its job's,
   * or the item of the PO's sales order when that order is all one item); null for stock
   * sheets and on every other line. Its disguised code goes after the PO number on the
   * supplier's copy (`poLineItemCode`, Trello card 120).
   */
  itemNo: Schema.NullOr(Schema.String),
  /**
   * The item code the line went to the supplier with, kept when the PO is printed or marked
   * sent: "" when it went without one, null while not sent from RL One.
   */
  sentItemCode: Schema.NullOr(Schema.String),
};

export class PurchaseOrderLine extends Schema.Class<PurchaseOrderLine>("PurchaseOrderLine")(
  purchaseOrderLineFields,
) {}

/** A PO line with its order's header fields, for the order book and chase lists. */
export class PurchaseOrderBookLine extends Schema.Class<PurchaseOrderBookLine>(
  "PurchaseOrderBookLine",
)({
  ...purchaseOrderLineFields,
  poType: PurchaseOrderType,
  category: PurchaseOrderCategory,
  /** The PO's currency: the line's price and values are in it, bar the `local` ones. */
  currencyCode: Code,
  /** Canadian dollars per one unit of `currencyCode`; null in Canadian dollars or a PO with no rate. */
  exchangeRate: Schema.NullOr(Schema.Number),
  supplierCode: Schema.String,
  supplierName: Schema.String,
  /** The supplier's own number, to chase it on; "" for none. */
  supplierPhone: Schema.String,
  /**
   * The day it is expected, as Expected deliveries gives it: the ETA the office set from what
   * the supplier said (`etaSet`), else the day our collection trip fetches it, else its due date.
   */
  etaOn: Schema.NullOr(IsoDate),
  etaPart: Schema.NullOr(Schema.Literals(["am", "pm"])),
  etaSet: Schema.Boolean,
  /** The supplier confirmed the ETA. */
  etaConfirmed: Schema.Boolean,
  /** The supplier's buyer (a `buyer` reference code), if it has one. */
  buyerCode: Schema.NullOr(Schema.String),
  orderDate: IsoDate,
  /** When the supplier acknowledged the line (OrderlineBOX `OrderAckn`), and who recorded it. */
  acknowledgedAt: Schema.NullOr(Schema.Date),
  acknowledgedBy: Schema.NullOr(Schema.String),
  /**
   * The value the buyer expects to be invoiced (OrderlineBOX `Value`); `null` when none was
   * entered, which means the line's own value, or for staff without `costs.view`.
   */
  expectedValue: Schema.NullOr(Schema.Number),
  /** The value of what has been received, at the line's price; `null` without `costs.view`. */
  receivedValue: Schema.NullOr(Schema.Number),
  /**
   * The supplier invoices billing the line (OrderlineBOX `InvNo`, `PCKt008a`) and the credit
   * notes against it, oldest first.
   */
  invoices: Schema.Array(Schema.Struct({ id: RowId, invoiceNo: Schema.String })),
  /** Quantity on those invoices, goods billed ahead of their coming included. */
  invoicedQty: Schema.Number,
  /** What the supplier invoiced for the line; `null` without `costs.view`. */
  invoicedValue: Schema.NullOr(Schema.Number),
  /**
   * What the supplier's credit notes gave back on the line, above 0: those settling a follow-up
   * of it, or naming its PO when it is the only line; `null` without `costs.view`.
   */
  creditedValue: Schema.NullOr(Schema.Number),
  /** Received and on no supplier invoice, and its worth at the line's price. */
  unbilledQty: Schema.Number,
  unbilledValue: Schema.NullOr(Schema.Number),
  /**
   * Billed and not here: not come yet, or sent back and not credited yet. Apart from price
   * differences, received + billed not received = invoiced - credited + unbilled.
   */
  billedNotReceivedQty: Schema.Number,
  billedNotReceivedValue: Schema.NullOr(Schema.Number),
  /**
   * OrderlineBOX "Inv Comp": the line is complete and every unit received is on a supplier
   * invoice.
   */
  invoiceComplete: Schema.Boolean,
  /**
   * The customer and spec the line is bought for: through its sales order line or job, the
   * PO's sales order, or the finished part it buys. `null` when it is for no customer.
   */
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  specNo: Schema.NullOr(ItemNo),
  specVersionNo: Schema.NullOr(Schema.Int),
  /**
   * The sales order line the line is bought for: its own (back-to-back), else its job's.
   * `linkedOrderNo` falls back to the PO's sales order when neither names a line.
   */
  linkedOrderNo: Schema.NullOr(Schema.Int),
  linkedOrderLineNo: Schema.NullOr(Schema.Int),
  /** That sales order line's due date (OrderlineBOX "SO Due"). */
  linkedDueOn: Schema.NullOr(IsoDate),
  /** The customer's PO for that line, else the order's (OrderlineBOX "Customer Ref"); "" none. */
  customerPo: Schema.String,
  /**
   * Pallets still to come: the outstanding quantity over the item's pallet quantity, rounded
   * up. `null` when the line buys no item with a pallet quantity (board, sundries).
   */
  pallets: Schema.NullOr(Schema.Int),
  /**
   * Area still to come, ft²: outstanding sheets times the sheet area on board lines, outstanding
   * items times the item's blank area on finished parts; `null` when neither is known.
   */
  areaFt2: Schema.NullOr(Schema.Number),
  /** The collection schedule's status (OrderlineBOX On Order / Ready / Collected / Late). */
  collectionStatus: CollectionStatus,
  /**
   * The collection trip the line is on, and that trip's date: the trip still to collect it,
   * else the last that collected some of it; null when on none.
   */
  collectionTripNo: Schema.NullOr(Schema.Int),
  /**
   * What that trip is: a collection trip, or a delivery trip collecting it at a collection
   * stop among its drops; null with no trip.
   */
  collectionTripKind: Schema.NullOr(Schema.Literals(["collection", "delivery"])),
  collectionTripDate: Schema.NullOr(IsoDate),
  /**
   * That trip has collected its part, so what is left to collect (`toCollectQty`) can go on
   * another trip.
   */
  collectionTripCollected: Schema.Boolean,
  /**
   * What is left to collect: the line's quantity less what it has received or trips have
   * collected, whichever is more; 0 once received in full or closed.
   */
  toCollectQty: Schema.Number,
  /**
   * The zone its collection address's post code maps to (PCKm020) and the colour that post
   * code highlights it in on the collection schedule: the PO's supplier address, else the
   * supplier's own. null when no post code entry covers it.
   */
  zoneCode: Schema.NullOr(Schema.String),
  postcodeColour: Schema.NullOr(PostCodeColour),
}) {}

/**
 * How order-book lines sort: by due date (no due date last), by the day they are expected
 * (`etaOn`) or by the PO's order date.
 */
export const PurchaseOrderLineSort = Schema.Literals(["due", "expected", "ordered"]);
export type PurchaseOrderLineSort = typeof PurchaseOrderLineSort.Type;

const purchaseOrderHeaderFields = {
  poNo: PositiveInt,
  type: PurchaseOrderType,
  category: PurchaseOrderCategory,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  supplierAddressId: Schema.NullOr(RowId),
  deliverTo: PurchaseDeliverTo,
  customerDeliveryAddressId: Schema.NullOr(RowId),
  salesOrderNo: Schema.NullOr(Schema.Int),
  /** The supplier's own number for the order, from their acknowledgement; "" until entered. */
  supplierOrderNo: Schema.String,
  /** The supplier quote request it was raised from, if any. */
  supplierRequestNo: Schema.NullOr(PositiveInt),
  orderDate: IsoDate,
  currencyCode: Schema.String,
  /** Home-currency value of one unit of `currencyCode`; `null` when not known or not needed. */
  exchangeRate: Schema.NullOr(Schema.Number),
  notes: Schema.String,
  status: PurchaseOrderStatus,
  createdAt: Schema.Date,
  /** Who raised the order; null for orders imported or raised before this was kept. */
  createdByName: Schema.NullOr(Schema.String),
  updatedAt: Schema.Date,
  /** The lines that are not cancelled and the PO's charges, added up; `null` without `costs.view`. */
  totalValue: Schema.NullOr(Schema.Number),
  /** Supplier follow-ups on its lines not yet cleared. */
  openFollowUps: Schema.Int,
  /**
   * How far a delivery may be over or under a line before goods-in treats it as a problem,
   * %: the supplier's shipping tolerance (`Supplier.boardTolerancePct`, default 10).
   */
  receiptTolerancePct: Schema.Number,
  /**
   * When the order was printed for the supplier (marked printed, or marked sent), and by
   * whom: OrderlineBOX's `orderslocked`. While set the order is locked: its header and lines
   * cannot be changed until it is unlocked (`unlockPurchaseOrder`, OrderlineBOX PCKs016).
   * Receiving, completing and cancelling stay open. `null` while not printed.
   */
  printedAt: Schema.NullOr(Schema.Date),
  printedByName: Schema.NullOr(Schema.String),
  /** The last time the order was unlocked after printing, and by whom; `null` if never. */
  unlockedAt: Schema.NullOr(Schema.Date),
  unlockedByName: Schema.NullOr(Schema.String),
};

/**
 * Whether a purchase order has gone to the supplier: `sent` once marked as sent (even if
 * unlocked since), `changed` when it was sent and, still open, no longer asks for the same,
 * `printed` when marked printed from a batch print but never marked as sent,
 * `not_sent` otherwise. The purchase order list's **Sent** column and filter, and the
 * dashboard's "not sent" queues, go by it.
 */
export const PurchaseOrderSendState = Schema.Literals(["not_sent", "changed", "printed", "sent"]);
export type PurchaseOrderSendState = typeof PurchaseOrderSendState.Type;

export class PurchaseOrderSummary extends Schema.Class<PurchaseOrderSummary>(
  "PurchaseOrderSummary",
)({
  ...purchaseOrderHeaderFields,
  lineCount: Schema.Int,
  /**
   * Lines, other than cancelled ones, nobody has put a price on: `totalValue` is without them, so
   * at 0 it is not known rather than nothing. `null` without `costs.view`.
   */
  noPriceLines: Schema.NullOr(Schema.Int),
  /** True while any line is open or part received. */
  outstanding: Schema.Boolean,
  /**
   * `null` for an order brought over from the old system and never printed or marked sent in
   * RL One: it was sent from the old system, which did not record it.
   */
  sendState: Schema.NullOr(PurchaseOrderSendState),
  /** The last time it was marked as sent; `null` if never. */
  lastSentAt: Schema.NullOr(Schema.Date),
}) {}

/** A receipt booked by mistake and cancelled: it counts for nothing, but is kept. */
const receiptCancelFields = {
  cancelledAt: Schema.NullOr(Schema.Date),
  cancelledByName: Schema.NullOr(Schema.String),
  cancelReason: Schema.String,
};

/**
 * The supplier delivered the goods straight to the customer: the receipt closes its PO lines and
 * can be matched to the supplier's invoice, but put nothing into stock.
 */
const DirectToCustomer = Schema.Boolean;

export class GoodsReceiptSummary extends Schema.Class<GoodsReceiptSummary>("GoodsReceiptSummary")({
  grnNo: PositiveInt,
  poNo: PositiveInt,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  supplierAdviceNo: Schema.String,
  receivedOn: IsoDate,
  createdAt: Schema.Date,
  lineCount: Schema.Int,
  totalQuantity: Schema.Number,
  directToCustomer: DirectToCustomer,
  ...receiptCancelFields,
}) {}

export class GoodsReceiptLine extends Schema.Class<GoodsReceiptLine>("GoodsReceiptLine")({
  id: RowId,
  poLineId: RowId,
  lineNo: PositiveInt,
  partId: Schema.NullOr(RowId),
  partNo: Schema.NullOr(Schema.String),
  description: Schema.String,
  quantity: Schema.Number,
  /** Part of `quantity` that arrived damaged. */
  damagedQty: Schema.Number,
  damageNote: Schema.String,
  markComplete: Schema.Boolean,
  /** Pallets the receipt put into stock (none for a non-stocked line). */
  palletIds: Schema.Array(RowId),
}) {}

export class GoodsReceipt extends Schema.Class<GoodsReceipt>("GoodsReceipt")({
  grnNo: PositiveInt,
  poNo: PositiveInt,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  supplierAdviceNo: Schema.String,
  receivedOn: IsoDate,
  createdAt: Schema.Date,
  directToCustomer: DirectToCustomer,
  ...receiptCancelFields,
  lines: Schema.Array(GoodsReceiptLine),
}) {}

/**
 * What a receipt line's load tags say: the goods, who and what they are for, and each pallet they
 * came in on that still has stock on it.
 */
export class GoodsReceiptTag extends Schema.Class<GoodsReceiptTag>("GoodsReceiptTag")({
  grnLineId: RowId,
  /** The PO line. */
  lineNo: PositiveInt,
  partNo: Schema.String,
  description: Schema.String,
  /** The customer the goods are for; null for general stock. */
  customerName: Schema.NullOr(Schema.String),
  customerRef: Schema.String,
  /** The customer's PO; empty when the goods are for no order. */
  customerPo: Schema.String,
  orderNo: Schema.NullOr(Schema.Int),
  orderLineNo: Schema.NullOr(Schema.Int),
  woNo: Schema.NullOr(Schema.Int),
  /** The item's inside size; 0 when it has none. */
  length16ths: Schema.Int,
  width16ths: Schema.Int,
  depth16ths: Schema.Int,
  bundled: Schema.Boolean,
  bundleQty: Schema.Number,
  pallets: Schema.Array(Schema.Struct({ palletId: RowId, quantity: Schema.Number })),
  /**
   * Board: the sheets that came in. Board is kept by the sheet, not the pallet, so it has no
   * `pallets`: whoever prints says how many sheets are in a stack.
   */
  sheets: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  /** Board: the item its job makes; null when it is for no job. */
  forPartNo: Schema.optionalKey(Schema.NullOr(Schema.String)),
}) {}

/**
 * The load tags of a goods receipt: its pallets still in stock, and its board. Rolls have none,
 * and neither does a line whose pallets are used up, a cancelled receipt, nor one that went
 * straight to the customer.
 */
export class GoodsReceiptTags extends Schema.Class<GoodsReceiptTags>("GoodsReceiptTags")({
  grnNo: PositiveInt,
  poNo: PositiveInt,
  supplierName: Schema.String,
  receivedOn: IsoDate,
  lines: Schema.Array(GoodsReceiptTag),
}) {}

/** How a purchase order went to the supplier. */
export const PurchaseOrderSendMethod = Schema.Literals(["email", "phone", "post", "other"]);
export type PurchaseOrderSendMethod = typeof PurchaseOrderSendMethod.Type;

/** A file that went with a send of a PO, with its revision as it was then. */
export class PurchaseOrderSentFile extends Schema.Class<PurchaseOrderSentFile>(
  "PurchaseOrderSentFile",
)({
  fileName: Schema.String,
  drawing: Schema.NullOr(AttachmentDrawing),
  revision: Schema.String,
  /** The PO line the file goes with; null for the whole PO. */
  lineNo: Schema.NullOr(Schema.Int),
}) {}

/** A send recorded on a purchase order: how, to whom, by whom and when. */
export class PurchaseOrderSend extends Schema.Class<PurchaseOrderSend>("PurchaseOrderSend")({
  id: PositiveInt,
  method: PurchaseOrderSendMethod,
  /** An email address, a name or a number as typed; may be empty. */
  sentTo: Schema.String,
  note: Schema.String,
  sentAt: Schema.Date,
  sentByName: Schema.NullOr(Schema.String),
  /**
   * The PO's files that went with it (Trello card 114): every file but old revisions of a
   * drawing, as they were when it was sent.
   */
  files: Schema.Array(PurchaseOrderSentFile),
}) {}

/**
 * What the supplier charges on a PO beside its lines (a tariff, freight, ink, a setup, pallets),
 * in the PO's currency. It prints on the PO, is in its total, and is billed once, when a
 * supplier invoice is matched.
 */
export const PurchaseOrderCharge = Schema.Struct({
  id: RowId,
  /** The `supplier_charge` code it was picked as; null when typed. */
  chargeType: Schema.NullOr(Schema.String),
  description: Schema.String,
  /** Null without `costs.view`. */
  value: Schema.NullOr(Schema.Number),
  /** The expense account its invoice line starts with. */
  nominal: Schema.String,
  /** The supplier invoice that bills it; null until one does. */
  invoiceId: Schema.NullOr(RowId),
  invoiceNo: Schema.NullOr(Schema.String),
});
export type PurchaseOrderCharge = typeof PurchaseOrderCharge.Type;

export const PurchaseOrderChargeInput = Schema.Struct({
  /** A charge the PO has already; left out for a new one. */
  id: Schema.optionalKey(RowId),
  chargeType: Schema.optionalKey(Code),
  description: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  value: NonNegative.check(atMost("amount")),
  /** Default: the charge type's account, else the supplier's default nominal. */
  nominal: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(40))),
});
export type PurchaseOrderChargeInput = typeof PurchaseOrderChargeInput.Type;

export class PurchaseOrder extends Schema.Class<PurchaseOrder>("PurchaseOrder")({
  ...purchaseOrderHeaderFields,
  charges: Schema.Array(PurchaseOrderCharge),
  /**
   * Where the supplier delivers when `deliverTo` is `customer`: the address the PO names
   * (`customerDeliveryAddressId`), else where its sales order goes now (the order's delivery
   * address, or the account's own). `null` for any other `deliverTo`. Staff without
   * `contacts.view` get its name only.
   */
  customerDeliveryAddress: Schema.NullOr(PrintedAddress),
  /**
   * The customer's address the supplier was last sent, while the order is open and now gives
   * another (`sendState` is then `changed`); `null` when it gives the same, or when that send
   * kept none. Its name only without `contacts.view`.
   */
  supplierHasAddress: Schema.NullOr(PrintedAddress),
  /**
   * The customer's PO for what it buys, when the supplier delivers to the customer: their dock
   * takes goods in by it, so the supplier's copy prints it. "" for any other PO, or none given.
   */
  customerPo: Schema.String,
  lines: Schema.Array(PurchaseOrderLine),
  receipts: Schema.Array(GoodsReceiptSummary),
  /** Every supplier follow-up on its lines, open first, then cleared. */
  followUps: Schema.Array(PurchaseFollowUp),
  /** Each time it was sent to the supplier, oldest first; empty while it has not been. */
  sends: Schema.Array(PurchaseOrderSend),
  /** As the list has it (`PurchaseOrderSummary.sendState`). */
  sendState: Schema.NullOr(PurchaseOrderSendState),
}) {}

/**
 * Which "Print board orders" tab a board PO is on: `job` when any of its lines (not
 * cancelled) is board for a job or a sales order line, or the PO is raised against a sales
 * order (Board to order, board decisions); `stock` otherwise (stock sheets, re-orders).
 */
export const BoardOrderKind = Schema.Literals(["stock", "job"]);
export type BoardOrderKind = typeof BoardOrderKind.Type;

/** A board PO on "Print board orders": one row of its tab. */
export class BoardOrderToPrint extends Schema.Class<BoardOrderToPrint>("BoardOrderToPrint")({
  poNo: PositiveInt,
  kind: BoardOrderKind,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  orderDate: IsoDate,
  /** Who raised it; null for orders imported or raised before this was kept. */
  createdByName: Schema.NullOr(Schema.String),
  /** The reader raised it. */
  mine: Schema.Boolean,
  /** Lines not cancelled. */
  lineCount: Schema.Int,
  /** Sheets ordered on those lines (rolls, ordered by weight, are left out). */
  sheets: Schema.Number,
  /** Thousands of square feet of board ordered on those lines: sheets × sheet area. */
  msf: Schema.Number,
  /** The earliest due date of those lines; null when none has one. */
  dueOn: Schema.NullOr(IsoDate),
  /** The jobs the board is for, lowest first; empty on a stock order. */
  jobNos: Schema.Array(Schema.Int),
  printedAt: Schema.NullOr(Schema.Date),
  printedByName: Schema.NullOr(Schema.String),
}) {}

/** How many recently printed board orders "Print board orders" lists. */
export const RECENTLY_PRINTED_BOARD_ORDERS = 50;

/** A new PO line. Defaults come from the part (description, unit, sheet area). */
export const NewPurchaseOrderLine = Schema.Struct({
  /**
   * Board PO: a board part or a roll part. Stocked product: a finished part. Sundry: none or
   * an `other` part.
   */
  partId: Schema.optionalKey(RowId),
  description: Schema.optionalKey(Schema.String),
  /** Roll lines: pounds. */
  quantity: Positive.check(atMost("quantity")),
  unitCode: Schema.optionalKey(Code),
  /** Roll lines: per ton. */
  price: Schema.optionalKey(NonNegative.check(atMost("price"))),
  /** Board sheets are `per_msf`, rolls `per_ton`, every other line `per_unit`. */
  priceBasis: Schema.optionalKey(PurchasePriceBasis),
  /** Board lines: area of one sheet; defaults to the part's deckle x chop. */
  sheetFt2: Schema.optionalKey(Positive.check(atMost("quantity"))),
  discountPct: Schema.optionalKey(NonNegative.check(atMost("percent"))),
  dueOn: Schema.optionalKey(IsoDate),
  /**
   * Job board: the job the board is for; received pallets are allocated to it. Rolls go to
   * general stock and take none.
   */
  worksOrderNo: Schema.optionalKey(Schema.Int),
  /** Back-to-back lines: the sales order line being bought for. */
  salesOrderLineId: Schema.optionalKey(RowId),
  /** Sundry lines only. The nominal defaults to the supplier's default nominal code. */
  expenseDepartment: Schema.optionalKey(Schema.String),
  expenseCostCentre: Schema.optionalKey(Schema.String),
  expenseNominal: Schema.optionalKey(Schema.String),
  /**
   * Stocked-product and back-to-back lines only. Stocked-product lines default both, with the
   * price and unit, from the supplier's price for the part (`supplier_part_prices`).
   */
  packSize: Schema.optionalKey(Positive.check(atMost("quantity"))),
  supplierRef: Schema.optionalKey(Schema.String),
  /** Stocked-product lines: order a spec version that is not the latest anyway. */
  acceptOlderVersion: Schema.optionalKey(Schema.Boolean),
  /** Tooling lines only, and required on them: the die or plates. */
  tooling: Schema.optionalKey(ToolingLineInput),
  /**
   * Board lines for a job whose item has mill scores: order the sheets with them (the
   * default) or plain. Ignored on a line with no mill scores.
   */
  withMillScores: Schema.optionalKey(Schema.Boolean),
});
export type NewPurchaseOrderLine = typeof NewPurchaseOrderLine.Type;

export const GoodsReceiptPalletInput = Schema.Struct({
  quantity: Positive.check(atMost("quantity")),
  palletTypeCode: Schema.optionalKey(Code),
  locationCode: Schema.optionalKey(Code),
});

export const GoodsReceiptLineInput = Schema.Struct({
  poLineId: RowId,
  quantity: Positive.check(atMost("quantity")),
  /**
   * Close the line even if less than the outstanding quantity arrived. Closing it more than
   * the supplier's tolerance short flags it to ask the supplier to send the rest.
   */
  markComplete: Schema.optionalKey(Schema.Boolean),
  /**
   * Confirms a quantity above what is outstanding. Needed whenever the line would receive
   * more than ordered; up to the supplier's tolerance over is allowed and flagged to ask the
   * supplier for credit, more is refused. Roll lines are never refused: any amount over is
   * allowed once confirmed, and flagged.
   */
  acceptOverReceipt: Schema.optionalKey(Schema.Boolean),
  /**
   * Confirms receiving against a line that is already complete (OrderlineBOX "ITEM ALREADY
   * COMPLETE - RECEIVE ARE YOU SURE?"). The line stays complete; anything above its ordered
   * quantity is an over-receipt as usual.
   */
  acceptCompleteLine: Schema.optionalKey(Schema.Boolean),
  /** How much of `quantity` arrived damaged; flags the line to ask for credit. */
  damagedQty: Schema.optionalKey(Positive.check(atMost("quantity"))),
  damageNote: Schema.optionalKey(Schema.String),
  /**
   * Board lines only: the sheets are not what was ordered (another size or grade), and what
   * came. They go into stock set aside: they cover no job and are not offered from stock until
   * somebody accepts them (`acceptReceivedBoard`). Flags the line to ask for credit.
   */
  notAsOrdered: Schema.optionalKey(Schema.String),
  /**
   * How the quantity is split over pallets (must add up to it). Left out, an item with a pallet
   * quantity comes in on full pallets and one for the rest; anything else on one pallet.
   */
  pallets: Schema.optionalKey(Schema.Array(GoodsReceiptPalletInput)),
  /**
   * The stock location the goods are put in, for each pallet that names none of its own; left
   * out, the main warehouse. Not for board, which is kept by the sheet, or lines never stocked.
   */
  locationCode: Schema.optionalKey(Code),
  /** Tooling lines only, and required on them: what the receiver checked. */
  tooling: Schema.optionalKey(ToolingReceiptInput),
});

/**
 * A stocked-product line names a part whose spec version is not the latest: OrderlineBOX's
 * "THIS IS NOT LATEST VERSION - USE LATEST INSTEAD??". Pass `acceptOlderVersion` to order it
 * anyway, or order `latestPartId` (null when the latest version has no part yet).
 */
export class NotLatestSpecVersion extends Schema.TaggedError<NotLatestSpecVersion>()(
  "NotLatestSpecVersion",
  {
    partId: RowId,
    partNo: Schema.String,
    specNo: ItemNo,
    versionNo: Schema.Int,
    latestVersionNo: Schema.Int,
    latestPartId: Schema.NullOr(RowId),
    latestPartNo: Schema.NullOr(Schema.String),
    message: Schema.String,
  },
) {}

/**
 * A bought-in product a stocked-product PO can order: a finished part whose spec version is
 * bought in to receive to stock, with what the given supplier charges for it, if anything.
 */
export class PurchasablePart extends Schema.Class<PurchasablePart>("PurchasablePart")({
  partId: RowId,
  partNo: Schema.String,
  description: Schema.String,
  customerCode: Schema.NullOr(Schema.String),
  /** The item and its versions; `null` for a stocked "Other" part (tape, wrap), which has none. */
  specNo: Schema.NullOr(ItemNo),
  versionNo: Schema.NullOr(Schema.Int),
  latestVersionNo: Schema.NullOr(Schema.Int),
  /** The part's own stock unit. */
  unitCode: Schema.String,
  /** The supplier's price on file: `null` when none, or for staff without `costs.view`. */
  supplierPrice: Schema.NullOr(Schema.Number),
  /** Whether the supplier has a price on file (true even when the price itself is hidden). */
  hasSupplierPrice: Schema.Boolean,
  supplierUnitCode: Schema.NullOr(Schema.String),
  packSize: Schema.NullOr(Schema.Number),
  supplierRef: Schema.String,
}) {}

/** What a supplier charges for a bought-in product. */
export class SupplierPartPrice extends Schema.Class<SupplierPartPrice>("SupplierPartPrice")({
  id: RowId,
  supplierCode: Schema.String,
  partId: RowId,
  partNo: Schema.String,
  description: Schema.String,
  /** Per `unitCode`; `null` for staff without `costs.view`. */
  price: Schema.NullOr(Schema.Number),
  unitCode: Schema.String,
  packSize: Schema.NullOr(Schema.Number),
  supplierRef: Schema.String,
  updatedAt: Schema.Date,
}) {}

/**
 * One roll a won chipboard partition or sheeter quote needs (rl-erp CONTRACT-10 round 22): the engine's roll
 * lines for one quantity break, grouped by grade and roll width. The engine picks
 * the roll width that wastes least across each piece's layout; quantities are converted to
 * pounds and tons at the matching roll part's basis weight, else the quote's.
 */
export class RollNeed extends Schema.Class<RollNeed>("RollNeed")({
  grade: Schema.String,
  rollWidthIn: Schema.Number,
  /** Which pieces come off this roll, e.g. ["Long pieces"]. */
  pieces: Schema.Array(Schema.String),
  sheets: Schema.Number,
  linFt: Schema.Number,
  msf: Schema.Number,
  /** Basis weight the weight is worked out at: the roll part's, else the quote's rates. */
  lbPerMsf: Schema.Number,
  lbs: Schema.Number,
  tons: Schema.Number,
  /** CAD per ton from the partition rates, or the sheeter quote. */
  quotedPerTon: Schema.Number,
  /** The active roll part of this grade and width; `null` = raising the PO adds one. */
  partId: Schema.NullOr(RowId),
  partNo: Schema.NullOr(Schema.String),
  /** The part's free stock and stock on order, lb (0 without a part). */
  freeLbs: Schema.Number,
  onOrderLbs: Schema.Number,
}) {}

export class RollNeedsBreak extends Schema.Class<RollNeedsBreak>("RollNeedsBreak")({
  seq: PositiveInt,
  quantity: Schema.Number,
}) {}

/** The rolls to order for a quote (or the spec made from it). */
export class RollNeeds extends Schema.Class<RollNeeds>("RollNeeds")({
  quoteNo: PositiveInt,
  quoteReference: Schema.String,
  specNo: Schema.NullOr(ItemNo),
  salesOrderNo: Schema.NullOr(PositiveInt),
  /** The break the rolls are for, and every break that could be chosen instead. */
  breakSeq: PositiveInt,
  quantity: Schema.Number,
  breaks: Schema.Array(RollNeedsBreak),
  rolls: Schema.Array(RollNeed),
}) {}

/** Which quote's rolls: give the quote, or the spec it was converted to. */
const RollSource = {
  quoteNo: Schema.optionalKey(PositiveInt),
  specNo: Schema.optionalKey(ItemNo),
  /** Defaults to the break that was ordered, else the first. */
  breakSeq: Schema.optionalKey(PositiveInt),
};

// ---------------------------------------------------------------------------------------
// Job board proposals (go-live questionnaire U1 and U2, 2026-12-14; BoardOrder.ts)

export const BoardHintKindSchema = Schema.Literals([
  "no_price",
  "below_minimum",
  "price_break",
  "cheaper_supplier",
  "stock_sheet",
  "tolerance",
]);

/** Something the buyer should know about a proposed line; never applied by itself. */
export class BoardProposalHint extends Schema.Class<BoardProposalHint>("BoardProposalHint")({
  kind: BoardHintKindSchema,
  message: Schema.String,
  /** The sheets to order if the buyer takes the hint. */
  quantity: Schema.NullOr(Schema.Number),
  /** The supplier to order from if the buyer takes the hint. */
  supplierCode: Schema.NullOr(Schema.String),
  /** What taking it saves against the line as proposed, in CAD (negative: it costs more). */
  saving: Schema.NullOr(Schema.Number),
  /** Stock sheet hints: the stock board part to use instead. */
  partId: Schema.NullOr(RowId),
}) {}

export class BoardPriceBandRow extends Schema.Class<BoardPriceBandRow>("BoardPriceBandRow")({
  fromFt2: Schema.Number,
  toFt2: Schema.Number,
  pricePerMsf: Schema.Number,
}) {}

/** A supplier that sells the job's grade: its price bands and board-order terms. */
export class BoardSupplierOption extends Schema.Class<BoardSupplierOption>("BoardSupplierOption")({
  supplierCode: Schema.String,
  supplierName: Schema.String,
  /** The spec's board supplier (a stock sheet's: the one it was last ordered from). */
  preferred: Schema.Boolean,
  /** The grade's preferred supplier for the sheet (Setup > Board grades): proposed first. */
  byRule: Schema.Boolean,
  /** The job's board of the grade was last bought from them, so a top-up is proposed to them. */
  supplying: Schema.optionalKey(Schema.Boolean),
  supplierRef: Schema.String,
  /** The supplier's own currency, which its POs are in: every price here is in it. */
  currencyCode: Schema.String,
  /** CAD per one unit of `currencyCode` today, to compare suppliers in; null without a rate. */
  exchangeRate: Schema.NullOr(Schema.Number),
  bands: Schema.Array(BoardPriceBandRow),
  minMsf: Schema.Number,
  smallOrderPremium: Schema.NullOr(Schema.Number),
  tolerancePct: Schema.Number,
  /** Its price per MSF and line value for the proposed sheets; null without a price. */
  pricePerMsf: Schema.NullOr(Schema.Number),
  value: Schema.NullOr(Schema.Number),
  /**
   * The board price book `bands` were read from, when the supplier has no price bands of its
   * own for the grade; absent when they are the supplier's own.
   */
  priceBook: Schema.optionalKey(Schema.String),
  /** The active price book linked to the supplier (Setup > Board prices), if one is. */
  priceBookCode: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** With no price on file for the grade: what was last paid for it, per MSF. */
  lastPaid: Schema.optionalKey(
    Schema.Struct({ pricePerMsf: Schema.Number, poNo: PositiveInt, on: IsoDate }),
  ),
}) {}

/** A stock sheet of the job's grade with free stock, for the stock-sheet hint. */
export class BoardStockOption extends Schema.Class<BoardStockOption>("BoardStockOption")({
  partId: RowId,
  partNo: Schema.String,
  /** Deckle and chop, inches. */
  sheetW: Schema.Number,
  sheetL: Schema.Number,
  onHand: Schema.Number,
  unitCost: Schema.Number,
  /** Tracked trim (`moveToTrim`) at $0, listed first so planning uses it before full board. */
  isTrim: Schema.Boolean,
}) {}

/**
 * A spec's component a board proposal is for: 1, 2 for its second component's blank, or
 * `INNER_SLEEVE_COMPONENT` (3) for a laminated item's inner sleeve.
 */
export const BoardComponent = Schema.Literals([1, 2, 3]);
export type BoardComponent = typeof BoardComponent.Type;

/** The board proposal component of a laminated item's inner sleeve. */
export const INNER_SLEEVE_COMPONENT = 3 as const;

/**
 * A job that needs corrugated board sheets and is short of them, with the board PO line RL One
 * proposes: the spec's sheet size, the sheets the job needs less those already covered (still
 * on order, held for it or issued to it), the spec's board supplier (else the cheapest that
 * sells the grade) at its price for that area. A job with nothing covered is proposed in full;
 * one with some board is proposed as a top-up once it is short by more than the supplier's
 * tolerance. A job whose spec has a second component (OrderlineBOX `dimwidth2`, `nodecal2`)
 * has a second proposal for that component's sheet, on the spec's grade and supplier, with its
 * own cover: board of the second component's sheet size covers it, and only it. A laminated
 * job whose inner sleeve is bought for it (the item names the sleeve's grade and supplier) has
 * a proposal for the sleeve's sheets on that grade and supplier: one sheet a box, the sleeve's
 * own blank when the item gives it one, else as tall as the outer's depth score and as long as
 * its blank (`innerSleeveOf`), as the job sheet and the
 * job's board count them. Board of the sleeve's grade covers it (of its sheet size only when
 * that is also the outer's grade), and not the outer.
 */
export class BoardProposal extends Schema.Class<BoardProposal>("BoardProposal")({
  worksOrderNo: Schema.Int,
  /**
   * The spec's component the sheets are for: 1, 2 for the second component's blank, or 3 for
   * a laminated item's inner sleeve. A job and its component identify the proposal.
   */
  component: BoardComponent,
  salesOrderNo: Schema.NullOr(Schema.Int),
  /** The line's customer PO, or the order's; empty with neither. */
  customerPo: Schema.String,
  lineNo: Schema.NullOr(Schema.Int),
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  specNo: ItemNo,
  versionNo: Schema.Int,
  partNo: Schema.String,
  description: Schema.String,
  jobQuantity: Schema.Number,
  jobDueOn: IsoDate,
  /** The customer's due date: the order line's, else the job's for a job with no order. */
  customerDueOn: IsoDate,
  /**
   * When the board is needed ("Board needed by"), the same rule as Board decisions: the board
   * required date the order was entered with, else the day of the job's first planned step not
   * done yet, else an estimate (`requiredByEstimated`): the planning settings' board lead days
   * (`PlanningSettings.boardLeadDays`) of the plant's working days before `customerDueOn`.
   */
  requiredBy: IsoDate,
  /** `requiredBy` is the estimate: the job has no board required date and nothing planned. */
  requiredByEstimated: Schema.Boolean,
  /** The day the job's first step still to do is planned; null when none is (`arrivesAfterRun`). */
  runsOn: Schema.NullOr(IsoDate),
  materialId: RowId,
  grade: Schema.String,
  fluteCode: Schema.NullOr(Schema.String),
  /** Blank, inches, and whether it may turn on a stock sheet (die cut). */
  blankW: Schema.Number,
  blankL: Schema.Number,
  rotate: Schema.Boolean,
  /**
   * A partition's pieces and how many of it its sheets give (first component only), so the
   * sheets can be checked and another sheet laid out; null for a box, or a partition with no
   * piece list on file.
   */
  partition: Schema.NullOr(SpecPartition),
  numberUp: Schema.Int,
  sheetDeckle16ths: Schema.Int,
  sheetChop16ths: Schema.Int,
  sheetFt2: Schema.Number,
  /**
   * The mill scores the sheet can be ordered with, in sixteenths: the item's for its first
   * component, its second component's for the second; empty for an inner sleeve, or when the
   * item records none. Board to order offers "With mill scores" (ticked) only when there are.
   */
  millScores16ths: Schema.Array(Schema.Int),
  /** The board part of this grade and size, if there is one; raising the PO adds it if not. */
  boardPartId: Schema.NullOr(RowId),
  boardPartNo: Schema.NullOr(Schema.String),
  /**
   * Exactly the sheets the component needs: quantity x its pieces a box / number up, rounded
   * up. No waste allowance.
   */
  neededSheets: Schema.Int,
  /**
   * Sheets already covered: still to come on the job's board PO lines, on pallets held for the
   * job, and issued to it (net of returns). For a one-component spec, counted as sheets
   * whatever their size. For a spec with a second component, the second component's are board
   * of its sheet size and the first's the rest; when both sheets are one size, the first takes
   * what it needs and the second the remainder.
   */
  orderedSheets: Schema.Number,
  heldSheets: Schema.Number,
  issuedSheets: Schema.Number,
  /**
   * Free sheets of exactly this grade and size, left over from other jobs, that make up what is
   * short: not stock sheets or trim, nor sheets a job higher on the list takes. Raising the PO
   * holds them for the job; `holdFreeBoardForJob` does when nothing is left to order.
   */
  freeSheets: Schema.Int,
  /**
   * What to order: the needed sheets less those covered and `freeSheets`, rounded up. 0 when the
   * free sheets cover the rest (within the supplier's tolerance): hold them instead.
   */
  sheets: Schema.Int,
  /** Blanks those sheets are for (two a box for a two-piece box), for laying out stock sheets. */
  shortBlanks: Schema.Number,
  msf: Schema.Number,
  supplierCode: Schema.NullOr(Schema.String),
  pricePerMsf: Schema.NullOr(Schema.Number),
  value: Schema.NullOr(Schema.Number),
  suppliers: Schema.Array(BoardSupplierOption),
  stockSheets: Schema.Array(BoardStockOption),
  hints: Schema.Array(BoardProposalHint),
  /**
   * The stock sheets already decided for the job, when they make too few of it: the proposal is
   * for the blanks they leave. Null for every other proposal.
   */
  stockDecided: Schema.NullOr(
    Schema.Struct({
      partNo: Schema.String,
      sheets: Schema.Number,
      /** Blanks those sheets make. */
      blanks: Schema.Number,
    }),
  ),
  /**
   * Sheets that came for the job but are not what was ordered, and what the receiver wrote:
   * accept them on the job, or order again. Null when there are none.
   */
  setAside: Schema.NullOr(Schema.Struct({ sheets: Schema.Number, note: Schema.String })),
  /** Why the job cannot be ordered from here yet; null when it can. */
  problem: Schema.NullOr(Schema.String),
}) {}

/**
 * An open job that is made from corrugated board but whose spec names no board (no grade and
 * supplier, no stock sheet), so Board to order cannot propose any: the spec needs its board.
 */
export class JobWithoutBoard extends Schema.Class<JobWithoutBoard>("JobWithoutBoard")({
  worksOrderNo: Schema.Int,
  salesOrderNo: Schema.NullOr(Schema.Int),
  /** The line's customer PO, or the order's; empty with neither. */
  customerPo: Schema.String,
  lineNo: Schema.NullOr(Schema.Int),
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  specNo: ItemNo,
  versionNo: Schema.Int,
  partNo: Schema.String,
  description: Schema.String,
  jobQuantity: Schema.Number,
  jobDueOn: IsoDate,
}) {}

/** One line of a back-to-back order: the item sold, and what the supplier is paid for it. */
export const BackToBackLineInput = Schema.Struct({
  specNo: ItemNo,
  /** Defaults to the latest version. */
  versionNo: Schema.optionalKey(PositiveInt),
  quantity: Positive.check(atMost("quantity")),
  /** The selling price; omit to take the customer's price on file. */
  sellPrice: Schema.optionalKey(NonNegative.check(atMost("price"))),
  /** When the customer wants it. */
  dueOn: IsoDate,
  /** When the supplier must deliver; defaults to the customer's due date. */
  requiredBy: Schema.optionalKey(IsoDate),
  /** What the supplier is paid, per `unitCode`; defaults to the supplier's price on file. */
  supplierPrice: Schema.optionalKey(NonNegative.check(atMost("price"))),
  /** Defaults to the supplier's unit on file, else each (EAC). */
  unitCode: Schema.optionalKey(Code),
  /** The supplier's own part reference; defaults to the one on file. */
  supplierRef: Schema.optionalKey(Schema.String),
  /** Defaults to the order's. */
  customerPo: Schema.optionalKey(Schema.String),
  description: Schema.optionalKey(Schema.String),
});
export type BackToBackLineInput = typeof BackToBackLineInput.Type;

/**
 * A back-to-back order (OrderlineBOX `PCKt018`): a sales order for the customer and the
 * supplier's PO (40xxx) for the same items, line for line, made together or not at all.
 */
export const EnterBackToBackOrderInput = Schema.Struct({
  customerCode: AccountCode,
  customerPo: Schema.optionalKey(Schema.String),
  orderDate: Schema.optionalKey(IsoDate),
  /** The customer's delivery address; null or omitted: the account's own. */
  deliveryAddressId: Schema.optionalKey(Schema.NullOr(RowId)),
  supplierCode: AccountCode,
  /**
   * Default `company`. `customer` sends it straight to where the order goes: its delivery
   * address, or the account's own address when it has none.
   */
  deliverTo: Schema.optionalKey(PurchaseDeliverTo),
  notes: Schema.optionalKey(Schema.String),
  lines: Schema.NonEmptyArray(BackToBackLineInput).pipe(Schema.check(Schema.isMaxLength(99))),
});
export type EnterBackToBackOrderInput = typeof EnterBackToBackOrderInput.Type;

/** One line of a back-to-back order could not be entered; nothing was saved. */
export class BackToBackLineRefused extends Schema.TaggedError<BackToBackLineRefused>()(
  "BackToBackLineRefused",
  {
    /** Its place in `lines`, from 1. */
    line: PositiveInt,
    message: Schema.String,
  },
) {}

/** What a back-to-back order made: the sales order and its PO. */
export class BackToBackOrder extends Schema.Class<BackToBackOrder>("BackToBackOrder")({
  salesOrderNo: PositiveInt,
  purchaseOrder: PurchaseOrder,
}) {}

/** A proposed line the buyer confirmed, as reviewed. */
export const ConfirmedBoardLine = Schema.Struct({
  worksOrderNo: Schema.Int,
  /** The proposal's component; defaults to 1. */
  component: Schema.optionalKey(BoardComponent),
  supplierCode: AccountCode,
  /** Sheets. */
  quantity: PositiveInt.check(atMost("quantity")),
  /** Defaults to the supplier's price for the area ordered. */
  pricePerMsf: Schema.optionalKey(NonNegative.check(atMost("price"))),
  /** Defaults to the proposal's required-by date. */
  dueOn: Schema.optionalKey(IsoDate),
  /**
   * A proposal with mill scores: order the sheets with them (the default) or plain. Ignored
   * when the proposal has none.
   */
  withMillScores: Schema.optionalKey(Schema.Boolean),
});
export type ConfirmedBoardLine = typeof ConfirmedBoardLine.Type;

/**
 * A bought-in component an open kit job is short of, with the PO line RL One proposes: the
 * quantity neither used, held for the kit nor on order for it, bought on the part's terms on
 * the kit's spec (at least its minimum order, plus its overs %), from the supplier and at the
 * cost entered on the kit's spec, its one-time set-up spread over the line
 * (`kitPartPriceEach`), as rl-erp's kit template costs it. Like job board, nothing is ordered
 * until a buyer confirms.
 */
export class KitPartProposal extends Schema.Class<KitPartProposal>("KitPartProposal")({
  kitWoNo: Schema.Int,
  salesOrderNo: Schema.NullOr(Schema.Int),
  /** The line's customer PO, or the order's; empty with neither. */
  customerPo: Schema.String,
  lineNo: Schema.NullOr(Schema.Int),
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  kitPartNo: Schema.String,
  kitDescription: Schema.String,
  partId: RowId,
  partNo: Schema.String,
  description: Schema.String,
  /** Kits on the job, and how many of the part go in each. */
  kitQuantity: Schema.Number,
  qtyPerKit: Schema.Number,
  requiredQty: Schema.Number,
  /** What to order. */
  quantity: Schema.Number,
  /** When it is wanted: the kit job's first planned operation, else its due date. */
  requiredBy: IsoDate,
  /**
   * The usual supplier, and what one costs in its currency: the supplier's price on file, else
   * the cost on the kit's spec, converted from CAD. Null when there is none.
   */
  supplierCode: Schema.NullOr(Schema.String),
  unitCost: Schema.NullOr(Schema.Number),
  /** The supplier's currency, and CAD per one unit of it today; null without a rate. */
  currencyCode: Schema.String,
  exchangeRate: Schema.NullOr(Schema.Number),
  /** The part's buying terms on the kit's spec: fewest sold (0 for none), overs %, set-up (CAD). */
  moq: NonNegative,
  oversPct: NonNegative,
  setupCost: NonNegative,
}) {}

/**
 * Units to buy for a kit part short by `short`: the shortfall plus the part's overs %, rounded
 * up, and at least its minimum order (rl-erp `legacy/js/templates/kit.js`). 0 when not short.
 */
export const kitPartBuyQty = (
  short: number,
  terms: { readonly moq: number; readonly oversPct: number },
): number =>
  short <= 0
    ? 0
    : Math.max(Math.round(terms.moq), Math.ceil(short * (1 + terms.oversPct / 100) - 1e-9));

/**
 * The price each on a kit part's PO line, in the currency of the supplier it is ordered from
 * (`to`): the unit cost plus its set-up spread over the line. Null when the part has no cost, or
 * there is no rate to put it in that currency at.
 */
export const kitPartPriceEach = (
  part: Pick<KitPartProposal, "unitCost" | "currencyCode" | "exchangeRate" | "setupCost">,
  to: PriceCurrency,
  quantity: number,
): number | null => {
  if (part.unitCost === null) return null;
  const unit = convertPrice(part.unitCost, part, to);
  const setup =
    part.setupCost > 0 && quantity > 0
      ? convertPrice(part.setupCost / quantity, HOME_PRICE_CURRENCY, to)
      : 0;
  return unit === null || setup === null ? null : roundPrice(unit + setup);
};

/** A proposed kit part line the buyer confirmed, as reviewed. */
export const ConfirmedKitPartLine = Schema.Struct({
  kitWoNo: Schema.Int,
  partId: RowId,
  supplierCode: AccountCode,
  /** May be rounded up to what the supplier sells; what the kits leave over becomes free stock. */
  quantity: Positive.check(atMost("quantity")),
  /**
   * Each, in the supplier's currency; defaults to the proposal's unit cost with its set-up
   * spread over the quantity (`kitPartPriceEach`), and is needed when that comes to nothing.
   */
  price: Schema.optionalKey(NonNegative.check(atMost("price"))),
  /** Defaults to the proposal's required-by date. */
  dueOn: Schema.optionalKey(IsoDate),
});
export type ConfirmedKitPartLine = typeof ConfirmedKitPartLine.Type;

/** Where a purchase order stands on the list: `part_received` is open with goods in. */
export const PurchaseOrderListStatus = Schema.Literals([
  "open",
  "part_received",
  "complete",
  "cancelled",
]);
export type PurchaseOrderListStatus = typeof PurchaseOrderListStatus.Type;

/** The columns the purchase order list can be sorted by on the server. */
export const purchaseOrderSorts = ["poNo", "supplier", "type", "orderDate"] as const;

/**
 * One page of the purchase order list (`pagePurchaseOrders`), searched, filtered and sorted
 * on the server. Newest order number first unless `sort` says otherwise.
 */
export const PagePurchaseOrdersInput = Schema.Struct({
  supplierCode: Schema.optionalKey(AccountCode),
  /** PO number, supplier code or name contains it. */
  search: Schema.optionalKey(Schema.String),
  types: Schema.optionalKey(Schema.Array(PurchaseOrderType)),
  statuses: Schema.optionalKey(Schema.Array(PurchaseOrderListStatus)),
  /** Only POs in one of these send states (orders from the old system match none). */
  sendStates: Schema.optionalKey(Schema.Array(PurchaseOrderSendState)),
  /** Only POs with an open or part-received line. */
  outstandingOnly: Schema.optionalKey(Schema.Boolean),
  sort: Schema.optionalKey(ListSort(purchaseOrderSorts)),
  ...PageRequest,
});
export type PagePurchaseOrdersInput = typeof PagePurchaseOrdersInput.Type;

const purchaseOrderLineFilters = {
  supplierCode: Schema.optionalKey(AccountCode),
  /** Only lines of suppliers this buyer looks after. */
  buyerCode: Schema.optionalKey(Code),
  poNo: Schema.optionalKey(PositiveInt),
  type: Schema.optionalKey(PurchaseOrderType),
  category: Schema.optionalKey(PurchaseOrderCategory),
  partId: Schema.optionalKey(RowId),
  worksOrderNo: Schema.optionalKey(Schema.Int),
  /** Lines bought for this sales order: for a line or job of it, or on a PO raised for it. */
  salesOrderNo: Schema.optionalKey(Schema.Int),
  status: Schema.optionalKey(PurchaseOrderLineStatus),
  /** Only open and part-received lines. */
  outstandingOnly: Schema.optionalKey(Schema.Boolean),
  dueFrom: Schema.optionalKey(IsoDate),
  dueTo: Schema.optionalKey(IsoDate),
  /** Expected (`etaOn`) from/to, inclusive. */
  expectedFrom: Schema.optionalKey(IsoDate),
  expectedTo: Schema.optionalKey(IsoDate),
  orderedFrom: Schema.optionalKey(IsoDate),
  orderedTo: Schema.optionalKey(IsoDate),
  /** Only open and part-received lines the supplier has not acknowledged. */
  unacknowledgedOnly: Schema.optionalKey(Schema.Boolean),
  /** Only lines with one of these collection statuses (the collection schedule). */
  collectionStatuses: Schema.optionalKey(Schema.Array(CollectionStatus)),
  /** Default `due`. */
  sortBy: Schema.optionalKey(PurchaseOrderLineSort),
};

/** What `listStaleBoardOrderLines` and `pageStaleBoardOrderLines` filter by. */
const listStaleBoardOrderLinesFilters = {
  orderedBefore: IsoDate,
  customerFrom: Schema.optionalKey(AccountCode),
  customerTo: Schema.optionalKey(AccountCode),
};

/** What `listPurchaseFollowUps` and `pagePurchaseFollowUps` filter by. */
const listPurchaseFollowUpsFilters = {
  poNo: Schema.optionalKey(PositiveInt),
  supplierCode: Schema.optionalKey(AccountCode),
  /** Only follow-ups not yet cleared. */
  openOnly: Schema.optionalKey(Schema.Boolean),
};

/** What `listGoodsReceipts` and `pageGoodsReceipts` filter by. */
const listGoodsReceiptsFilters = {
  poNo: Schema.optionalKey(PositiveInt),
  supplierCode: Schema.optionalKey(AccountCode),
  partId: Schema.optionalKey(RowId),
  receivedFrom: Schema.optionalKey(IsoDate),
  receivedTo: Schema.optionalKey(IsoDate),
};

/** An open PO whose supplier was sent a delivery address that has changed since. */
export class SentToOldAddress extends Schema.Class<SentToOldAddress>("SentToOldAddress")({
  poNo: PositiveInt,
  supplierName: Schema.String,
  /** The last time it was marked as sent. */
  sentAt: Schema.Date,
}) {}

/** Which POs to look at: those that meet every one given. */
export const SentToOldAddressInput = Schema.Struct({
  /** Bought for these sales orders. */
  orderNos: Schema.optionalKey(
    Schema.Array(PositiveInt).pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(200))),
  ),
  /** That now go to this delivery address. */
  deliveryAddressId: Schema.optionalKey(RowId),
  /** That now go to this customer, whichever of its addresses. */
  customerCode: Schema.optionalKey(AccountCode),
});
export type SentToOldAddressInput = typeof SentToOldAddressInput.Type;

/** Purchase orders and goods-in. */
export class PurchasingRpcs extends RpcGroup.make(
  Rpc.make("listPurchaseOrders", {
    payload: {
      supplierCode: Schema.optionalKey(AccountCode),
      type: Schema.optionalKey(PurchaseOrderType),
      category: Schema.optionalKey(PurchaseOrderCategory),
      status: Schema.optionalKey(PurchaseOrderStatus),
      /** Only POs with an open or part-received line. */
      outstandingOnly: Schema.optionalKey(Schema.Boolean),
      salesOrderNo: Schema.optionalKey(Schema.Int),
      orderedFrom: Schema.optionalKey(IsoDate),
      orderedTo: Schema.optionalKey(IsoDate),
      ...Paging,
    },
    success: Schema.Array(PurchaseOrderSummary),
  }),
  /**
   * The open POs, delivered straight to a customer, whose supplier was sent another address than
   * the PO gives now: what to tell a supplier after an order, an address or an account moves.
   */
  Rpc.make("listPurchaseOrdersSentToOldAddress", {
    payload: SentToOldAddressInput,
    success: Schema.Array(SentToOldAddress),
  }),
  Rpc.make("pagePurchaseOrders", {
    payload: PagePurchaseOrdersInput,
    success: ListPage(PurchaseOrderSummary),
  }),
  Rpc.make("listPurchaseOrderLines", {
    payload: { ...purchaseOrderLineFilters, ...Paging },
    success: Schema.Array(PurchaseOrderBookLine),
  }),
  /** `listPurchaseOrderLines` a page at a time, with no cap. */
  Rpc.make("pagePurchaseOrderLines", {
    payload: { ...purchaseOrderLineFilters, ...PageRequest },
    success: ListPage(PurchaseOrderBookLine),
  }),
  /** Record or clear the supplier's acknowledgement of a line (order book, `OrderAckn`). */
  Rpc.make("setPurchaseOrderLineAcknowledged", {
    payload: { id: RowId, acknowledged: Schema.Boolean },
    success: PurchaseOrderBookLine,
    error: NotFound,
  }),
  /**
   * The value the buyer expects to be invoiced for a line (order book, `Value`); `null` clears
   * it. A cost: the handler also needs `costs.view`.
   */
  Rpc.make("setPurchaseOrderLineExpectedValue", {
    payload: { id: RowId, expectedValue: Schema.NullOr(NonNegative.check(atMost("amount"))) },
    success: PurchaseOrderBookLine,
    error: NotFound,
  }),
  Rpc.make("getPurchaseOrder", {
    payload: { poNo: PositiveInt },
    success: PurchaseOrder,
    error: NotFound,
  }),
  Rpc.make("createPurchaseOrder", {
    payload: {
      type: PurchaseOrderType,
      /** Defaults by type: board raw_material, sundry sundries, the others bought_in. */
      category: Schema.optionalKey(PurchaseOrderCategory),
      supplierCode: AccountCode,
      supplierAddressId: Schema.optionalKey(RowId),
      deliverTo: Schema.optionalKey(PurchaseDeliverTo),
      /**
       * Where it goes when delivering to the customer. A back-to-back PO may leave it out to
       * go wherever its sales order goes (the order's delivery address, or the account's own
       * when it has none), and must not name another customer's; any other PO must give it.
       */
      customerDeliveryAddressId: Schema.optionalKey(RowId),
      /**
       * Back-to-back: defaults to the sales order of the first line. Sundry: the sales order
       * it is bought for (OrderlineBOX `manorder`), a reference that must exist.
       */
      salesOrderNo: Schema.optionalKey(Schema.Int),
      orderDate: Schema.optionalKey(IsoDate),
      /** Defaults to the supplier's currency. */
      currencyCode: Schema.optionalKey(Code),
      /** Foreign-currency POs only: home-currency value of one unit of the PO's currency. */
      exchangeRate: Schema.optionalKey(Positive.check(atMost("exchangeRate"))),
      notes: Schema.optionalKey(Schema.String),
      lines: Schema.optionalKey(Schema.Array(NewPurchaseOrderLine)),
    },
    success: PurchaseOrder,
    error: Schema.Union([
      NeedsConfirming,
      NotFound,
      UnknownReference,
      InvalidState,
      ValidationFailed,
      NotLatestSpecVersion,
    ]),
  }),
  /** Refused (`InvalidState`) while the order is printed: unlock it first. */
  Rpc.make("updatePurchaseOrder", {
    payload: {
      poNo: PositiveInt,
      ...Opened,
      /**
       * Another supplier, for a PO that has never been sent and has nothing received or billed.
       * Refused (`InvalidState`) while it has board or roll lines, whose grades and prices are the
       * supplier's, and while it has any line or charge priced in another currency than the new
       * supplier's. The order address goes back to the supplier's own.
       */
      supplierCode: Schema.optionalKey(AccountCode),
      notes: Schema.optionalKey(Schema.String),
      supplierAddressId: Schema.optionalKey(Schema.NullOr(RowId)),
      /**
       * `customer` on a back-to-back PO that names no address goes wherever its sales order
       * goes. Moving off `customer` forgets an address the PO named.
       */
      deliverTo: Schema.optionalKey(PurchaseDeliverTo),
      /** null on a back-to-back PO: follow its sales order. */
      customerDeliveryAddressId: Schema.optionalKey(Schema.NullOr(RowId)),
      salesOrderNo: Schema.optionalKey(Schema.NullOr(Schema.Int)),
      /** Foreign-currency POs only; null clears it. */
      exchangeRate: Schema.optionalKey(Schema.NullOr(Positive.check(atMost("exchangeRate")))),
    },
    success: PurchaseOrder,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * Every charge the PO is to have: ones it has and are left out come off, ones with no `id` are
   * added. Refused (`InvalidState`) while the order is printed or once it is cancelled, and for
   * changing or taking off a charge a supplier invoice bills.
   */
  Rpc.make("setPurchaseOrderCharges", {
    payload: {
      poNo: PositiveInt,
      charges: Schema.Array(PurchaseOrderChargeInput),
      ...Opened,
    },
    success: PurchaseOrder,
    error: Schema.Union([
      NeedsConfirming,
      ValidationFailed,
      NotFound,
      InvalidState,
      UnknownReference,
    ]),
  }),
  /** Refused (`InvalidState`) while the order is printed: unlock it first. */
  Rpc.make("addPurchaseOrderLine", {
    payload: { poNo: PositiveInt, line: NewPurchaseOrderLine },
    success: PurchaseOrderLine,
    error: Schema.Union([
      NeedsConfirming,
      NotFound,
      UnknownReference,
      InvalidState,
      ValidationFailed,
      NotLatestSpecVersion,
    ]),
  }),
  /**
   * Refused (`InvalidState`) while the order is printed: unlock it first. A change to only the job
   * of a sundry that isn't stocked is allowed: that is our costing, and the supplier never sees it.
   */
  Rpc.make("updatePurchaseOrderLine", {
    payload: {
      id: RowId,
      ...Opened,
      description: Schema.optionalKey(Schema.String),
      /** Never below the received quantity. On a complete line it needs `reopen: true`. */
      quantity: Schema.optionalKey(Positive.check(atMost("quantity"))),
      unitCode: Schema.optionalKey(Code),
      price: Schema.optionalKey(NonNegative.check(atMost("price"))),
      sheetFt2: Schema.optionalKey(Positive.check(atMost("quantity"))),
      discountPct: Schema.optionalKey(NonNegative.check(atMost("percent"))),
      dueOn: Schema.optionalKey(Schema.NullOr(IsoDate)),
      worksOrderNo: Schema.optionalKey(Schema.NullOr(Schema.Int)),
      /** Sundry lines only. */
      expenseDepartment: Schema.optionalKey(Schema.String),
      expenseCostCentre: Schema.optionalKey(Schema.String),
      expenseNominal: Schema.optionalKey(Schema.String),
      /** Stocked-product and back-to-back lines only. */
      packSize: Schema.optionalKey(Schema.NullOr(Positive.check(atMost("quantity")))),
      supplierRef: Schema.optionalKey(Schema.String),
      /** Reopen a complete line by raising its quantity above what was received. */
      reopen: Schema.optionalKey(Schema.Boolean),
      /** Tooling lines only: replaces the die or plate details while nothing is received. */
      tooling: Schema.optionalKey(ToolingLineInput),
      /** Board lines with mill scores only: order the sheets with them, or plain. */
      withMillScores: Schema.optionalKey(Schema.Boolean),
    },
    success: PurchaseOrderLine,
    error: Schema.Union([
      NeedsConfirming,
      NotFound,
      UnknownReference,
      InvalidState,
      ValidationFailed,
    ]),
  }),
  /** Closes a line: nothing more is expected on it. */
  Rpc.make("completePurchaseOrderLine", {
    payload: {
      id: RowId,
      /**
       * Whether a line closed more than the supplier's tolerance short raises a follow-up asking
       * for the rest. Default true.
       */
      askForRest: Schema.optionalKey(Schema.Boolean),
    },
    success: PurchaseOrderLine,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("cancelPurchaseOrderLine", {
    payload: { id: RowId },
    success: PurchaseOrderLine,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Cancels a whole purchase order: every open line is cancelled, and the supplier is asked for
   * nothing more. Once goods have come in it needs `received`, or it is refused:
   * `keep` the goods, closing their lines at what came, or `cancel_receipts`, which takes the
   * goods out of stock again as cancelling each receipt does (refused as that is, all or nothing;
   * needs `goods.receive`, unless the goods went straight to the customer).
   */
  Rpc.make("cancelPurchaseOrder", {
    payload: {
      poNo: PositiveInt,
      received: Schema.optionalKey(Schema.Literals(["keep", "cancel_receipts"])),
    },
    success: PurchaseOrder,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * The supplier's own number for the order ("" clears it). Ours to look the PO up by: it is on no
   * document, and entering it does not unlock the order or make it "changed since sent".
   */
  Rpc.make("setPurchaseOrderSupplierNo", {
    payload: {
      poNo: PositiveInt,
      supplierOrderNo: Schema.String.check(Schema.isMaxLength(60)),
    },
    success: PurchaseOrder,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Records that the purchase order went to the supplier: how, to whom and with a note. A PO
   * can be sent more than once (a reprint after a change); each send is kept, with the files
   * that went with it and their revisions (every file but old revisions of a drawing).
   */
  Rpc.make("recordPurchaseOrderSent", {
    payload: {
      poNo: PositiveInt,
      method: PurchaseOrderSendMethod,
      sentTo: Schema.optionalKey(Schema.String),
      note: Schema.optionalKey(Schema.String),
    },
    success: PurchaseOrder,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Purchase orders to print in one run (OrderlineBOX Board Orders, Batch `PCKp005` and Select
   * `PCKp045`): the given numbers, or those matching the filters, lowest number first, at most
   * 100. Cancelled orders are left out.
   */
  Rpc.make("listPurchaseOrdersToPrint", {
    payload: {
      /** These orders (a selection); the filters below are then ignored. */
      poNos: Schema.optionalKey(
        Schema.Array(PositiveInt).pipe(Schema.check(Schema.isMaxLength(100))),
      ),
      type: Schema.optionalKey(PurchaseOrderType),
      supplierCode: Schema.optionalKey(AccountCode),
      orderedFrom: Schema.optionalKey(IsoDate),
      orderedTo: Schema.optionalKey(IsoDate),
      /** Only orders not printed yet (or unlocked since). */
      unprintedOnly: Schema.optionalKey(Schema.Boolean),
      /** Board orders on one tab of "Print board orders" (`BoardOrderKind`). */
      boardKind: Schema.optionalKey(BoardOrderKind),
    },
    success: Schema.Array(PurchaseOrder),
  }),
  /**
   * The open board orders "Print board orders" lists on one tab (stock board or job orders):
   * those not printed or sent yet, oldest first; with `printed`, the most recently printed
   * (`RECENTLY_PRINTED_BOARD_ORDERS`), newest first.
   */
  Rpc.make("listBoardOrdersToPrint", {
    payload: {
      kind: BoardOrderKind,
      printed: Schema.optionalKey(Schema.Boolean),
    },
    success: Schema.Array(BoardOrderToPrint),
  }),
  /**
   * Marks orders printed (OrderlineBOX `PCKp005`), which locks them against changes. Orders
   * already printed keep their first print; cancelled orders are skipped. Returns how many
   * were marked.
   */
  Rpc.make("markPurchaseOrdersPrinted", {
    payload: {
      poNos: Schema.Array(PositiveInt).pipe(
        Schema.check(Schema.isMinLength(1)),
        Schema.check(Schema.isMaxLength(100)),
      ),
    },
    success: Schema.Struct({ marked: Schema.Int }),
    error: NotFound,
  }),
  /**
   * Unlocks a printed order so it can be changed again (OrderlineBOX Unlock Printed PO,
   * `PCKs016`). It counts as not printed until it is printed or sent again.
   */
  Rpc.make("unlockPurchaseOrder", {
    payload: { poNo: PositiveInt },
    success: PurchaseOrder,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Old board orders nothing needs any more (OrderlineBOX Delete Board Orders, `PCKs003`):
   * board PO lines still open with nothing received, ordered before the date, and for no live
   * sales order (no job or order, or one that is complete or cancelled). Narrowed to the
   * customers in a code range when given. Oldest first, at most 500.
   */
  Rpc.make("listStaleBoardOrderLines", {
    payload: listStaleBoardOrderLinesFilters,
    success: Schema.Array(PurchaseOrderBookLine),
  }),
  /** `listStaleBoardOrderLines` a page at a time, with no cap. */
  Rpc.make("pageStaleBoardOrderLines", {
    payload: { ...listStaleBoardOrderLinesFilters, ...PageRequest },
    success: ListPage(PurchaseOrderBookLine),
  }),
  /**
   * Cancels several PO lines at once, each by the rules of `cancelPurchaseOrderLine` (refused
   * once anything has been received on it). All or nothing; lines already cancelled are left
   * as they are. Returns how many were cancelled.
   */
  Rpc.make("cancelPurchaseOrderLines", {
    payload: {
      ids: Schema.Array(RowId).pipe(
        Schema.check(Schema.isMinLength(1)),
        Schema.check(Schema.isMaxLength(500)),
      ),
    },
    success: Schema.Struct({ cancelled: Schema.Int }),
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("receiveGoods", {
    payload: {
      poNo: PositiveInt,
      supplierAdviceNo: Schema.optionalKey(Schema.String),
      receivedOn: Schema.optionalKey(IsoDate),
      /** A retried request with the same key returns the GRN it already made. */
      idempotencyKey: Schema.optionalKey(Schema.NonEmptyString),
      /**
       * The supplier delivered them straight to the customer: nothing goes into stock. Refused on
       * a PO that delivers to us, and with pallets.
       */
      directToCustomer: Schema.optionalKey(Schema.Boolean),
      lines: Schema.Array(GoodsReceiptLineInput).pipe(Schema.check(Schema.isMinLength(1))),
    },
    success: GoodsReceipt,
    error: Schema.Union([
      NeedsConfirming,
      NotFound,
      UnknownReference,
      InvalidState,
      ValidationFailed,
      OverReceiptRefused,
    ]),
  }),
  /**
   * One supplier delivery note that covers lines of several of the supplier's POs, booked in one
   * go (OrderlineBOX Receive Orders By Supplier, `PCKt029`): one GRN per PO, each carrying the
   * delivery note number, all booked or none. Lines are checked as `receiveGoods` checks them.
   */
  Rpc.make("receiveSupplierDelivery", {
    payload: {
      supplierCode: AccountCode,
      supplierAdviceNo: Schema.optionalKey(Schema.String),
      receivedOn: Schema.optionalKey(IsoDate),
      /** A retried request with the same key returns the GRNs it already made. */
      idempotencyKey: Schema.optionalKey(Schema.NonEmptyString),
      lines: Schema.Array(GoodsReceiptLineInput).pipe(Schema.check(Schema.isMinLength(1))),
    },
    success: Schema.Array(GoodsReceipt),
    error: Schema.Union([
      NeedsConfirming,
      NotFound,
      UnknownReference,
      InvalidState,
      ValidationFailed,
      OverReceiptRefused,
    ]),
  }),
  /**
   * A back-to-back order: the sales order and the supplier's PO for its lines, in one
   * transaction. Each sales line gets PO line n; a line with a job takes the job off the plan,
   * as buying a line whole does.
   */
  Rpc.make("enterBackToBackOrder", {
    payload: EnterBackToBackOrderInput,
    success: BackToBackOrder,
    error: Schema.Union([
      NeedsConfirming,
      NotFound,
      UnknownReference,
      InvalidState,
      ValidationFailed,
      BackToBackLineRefused,
    ]),
  }),
  /**
   * Bought-in products a stocked-product PO from this supplier can order (by part number),
   * with the supplier's price on file. Matches part number or description.
   */
  Rpc.make("listPurchasableParts", {
    payload: {
      supplierCode: AccountCode,
      search: Schema.optionalKey(Schema.String),
      ...Paging,
    },
    success: Schema.Array(PurchasablePart),
    error: NotFound,
  }),
  /** Supplier prices for bought-in products, by part number. */
  Rpc.make("listSupplierPartPrices", {
    payload: {
      supplierCode: Schema.optionalKey(AccountCode),
      partId: Schema.optionalKey(RowId),
      ...Paging,
    },
    success: Schema.Array(SupplierPartPrice),
  }),
  /** Sets what a supplier charges for a bought-in product (one price per supplier and part). */
  Rpc.make("upsertSupplierPartPrice", {
    payload: {
      supplierCode: AccountCode,
      partId: RowId,
      price: NonNegative.check(atMost("price")),
      /** Defaults to the part's unit. */
      unitCode: Schema.optionalKey(Code),
      packSize: Schema.optionalKey(Schema.NullOr(Positive.check(atMost("quantity")))),
      supplierRef: Schema.optionalKey(Schema.String),
      ...Opened,
    },
    success: SupplierPartPrice,
    error: Schema.Union([NotFound, UnknownReference, ValidationFailed, InvalidState]),
  }),
  Rpc.make("deleteSupplierPartPrice", {
    payload: { id: RowId },
    error: NotFound,
  }),
  /** Supplier follow-ups raised by goods-in, newest first. */
  Rpc.make("listPurchaseFollowUps", {
    payload: { ...listPurchaseFollowUpsFilters, ...Paging },
    success: Schema.Array(PurchaseFollowUp),
  }),
  /** `listPurchaseFollowUps` a page at a time, with no cap. */
  Rpc.make("pagePurchaseFollowUps", {
    payload: { ...listPurchaseFollowUpsFilters, ...PageRequest },
    success: ListPage(PurchaseFollowUp),
  }),
  /** Marks a follow-up resolved, recording who cleared it and when. */
  Rpc.make("clearPurchaseFollowUp", {
    payload: { id: RowId, note: Schema.optionalKey(Schema.String) },
    success: PurchaseFollowUp,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Takes sheets that came in as not what was ordered (`GoodsReceiptLineInput.notAsOrdered`):
   * the receipt line's sheets then count for their job, or as free stock, like any others. The
   * follow-up stays open for the credit. Refused when none are set aside.
   */
  Rpc.make("acceptReceivedBoard", {
    payload: { grnLineId: RowId, note: Schema.optionalKey(Schema.String) },
    success: Schema.Struct({ sheets: Schema.Number, worksOrderNo: Schema.NullOr(Schema.Int) }),
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("listGoodsReceipts", {
    payload: { ...listGoodsReceiptsFilters, ...Paging },
    success: Schema.Array(GoodsReceiptSummary),
  }),
  /** `listGoodsReceipts` a page at a time, with no cap. */
  Rpc.make("pageGoodsReceipts", {
    payload: { ...listGoodsReceiptsFilters, ...PageRequest },
    success: ListPage(GoodsReceiptSummary),
  }),
  Rpc.make("getGoodsReceipt", {
    payload: { grnNo: PositiveInt },
    success: GoodsReceipt,
    error: NotFound,
  }),
  /** What to print on the load tags of the pallets a receipt put into stock. */
  Rpc.make("goodsReceiptTags", {
    payload: { grnNo: PositiveInt },
    success: GoodsReceiptTags,
    error: NotFound,
  }),
  /**
   * Cancels a goods receipt booked by mistake: its quantities come off the PO lines (which
   * reopen), the pallets it made are emptied and its supplier follow-ups cleared; on outwork
   * the job step it booked is taken back and reopened. Refused when any of its stock has been
   * issued, moved, allocated or adjusted, or when its job has been completed or closed.
   * A receipt of goods delivered straight to the customer needs a reason.
   */
  Rpc.make("cancelGoodsReceipt", {
    payload: { grnNo: PositiveInt, reason: Schema.optionalKey(Schema.String) },
    success: GoodsReceipt,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /** The rolls a won chipboard partition or sheeter quote, or its spec, needs. */
  Rpc.make("rollNeeds", {
    payload: RollSource,
    success: RollNeeds,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * Raises a board PO for the rolls a quote or spec needs, in one action: each roll's MSF is
   * converted to pounds at its roll part's basis weight (adding the roll part when there is
   * none), priced per ton, for general stock.
   */
  Rpc.make("raiseRollPurchaseOrder", {
    payload: {
      ...RollSource,
      supplierCode: AccountCode,
      /** In the supplier's currency; defaults to the quote's price, converted from CAD. */
      pricePerTon: Schema.optionalKey(NonNegative.check(atMost("price"))),
      dueOn: Schema.optionalKey(IsoDate),
      notes: Schema.optionalKey(Schema.String),
    },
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
   * Jobs that need corrugated board sheets and are short of them, each with a proposed board
   * PO line (in full, or a top-up) and hints for the buyer (go-live questionnaire U1, U2).
   * A job whose board is lying free in its own size is listed with 0 sheets to order until they
   * are held for it.
   */
  Rpc.make("listJobBoardProposals", {
    payload: {
      /** Only jobs due in this range (OrderlineBOX Board Shortages' due dates). */
      dueFrom: Schema.optionalKey(IsoDate),
      dueTo: Schema.optionalKey(IsoDate),
    },
    success: Schema.Array(BoardProposal),
  }),
  /** Open jobs whose spec names no board, which Board to order cannot propose (3.1). */
  Rpc.make("listJobsWithoutBoard", {
    payload: {
      dueFrom: Schema.optionalKey(IsoDate),
      dueTo: Schema.optionalKey(IsoDate),
    },
    success: Schema.Array(JobWithoutBoard),
  }),
  /**
   * Raises the board POs for the lines a buyer confirmed: one PO per supplier from the board
   * series, each line for its job at its component's sheet size (adding the board part of that
   * grade and size when there is none). Free sheets of the job's own size that make up what is
   * not ordered are held for it. Refuses a job (or component) no longer short of board,
   * a job and component on two lines, or a supplier that does not sell the grade.
   */
  Rpc.make("raiseJobBoardPurchaseOrders", {
    payload: {
      lines: Schema.Array(ConfirmedBoardLine).pipe(Schema.check(Schema.isMinLength(1))),
      notes: Schema.optionalKey(Schema.String),
    },
    success: Schema.Array(PurchaseOrder),
    error: Schema.Union([
      NeedsConfirming,
      NotFound,
      UnknownReference,
      InvalidState,
      ValidationFailed,
    ]),
  }),
  /**
   * Holds the free sheets of a job component's own grade and size (`BoardProposal.freeSheets`)
   * for the job, so it needs fewer bought, or none. Refused when there are none for it.
   */
  Rpc.make("holdFreeBoardForJob", {
    payload: {
      woNo: PositiveInt,
      /** The proposal's component; defaults to 1. */
      component: Schema.optionalKey(BoardComponent),
    },
    success: Schema.Struct({ sheets: Schema.Number }),
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** Bought-in components open kit jobs are short of, each with a proposed PO line. */
  Rpc.make("listKitPartProposals", {
    payload: {},
    success: Schema.Array(KitPartProposal),
  }),
  /**
   * Raises the POs for the kit parts a buyer confirmed, in the bought-in category: one per
   * supplier, with bought-in specs (stocked-product POs) apart from other parts (sundry POs).
   * Each line is for its kit job, so goods-in holds what arrives for the kit. Refuses a part
   * the kit is no longer short of.
   */
  Rpc.make("raiseKitPartPurchaseOrders", {
    payload: {
      lines: Schema.Array(ConfirmedKitPartLine).pipe(Schema.check(Schema.isMinLength(1))),
      notes: Schema.optionalKey(Schema.String),
    },
    success: Schema.Array(PurchaseOrder),
    error: Schema.Union([
      NeedsConfirming,
      NotFound,
      UnknownReference,
      InvalidState,
      ValidationFailed,
    ]),
  }),
).middleware(Authentication) {}
