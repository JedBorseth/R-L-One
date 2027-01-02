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
import { NeedsConfirming, PurchaseRefusals } from "./Surprising.ts";
import { DieType, InUseCondition, ToolingColours, ToolingKind, ToolingNumber } from "./Tooling.ts";

/** What RL Packaging keeps its books in. */
export const HOME_CURRENCY = "CAD";

/** CAD per one unit of the currency; null when there is no rate. */
export interface PriceCurrency {
  readonly currencyCode: string;
  readonly exchangeRate: number | null;
}
export const HOME_PRICE_CURRENCY: PriceCurrency = { currencyCode: HOME_CURRENCY, exchangeRate: 1 };

/** Unrounded; null without a rate for either. */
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
/** To 4 decimals. */
export const roundPrice = (price: number) => Math.round(price * 10_000) / 10_000;

/** Sets the PO number series: board 70xxx, sundry 50xxx, the two bought-in types 40xxx. */
export const PurchaseOrderType = Schema.Literals(purchaseOrderTypes);
export type PurchaseOrderType = typeof PurchaseOrderType.Type;

export const PurchaseOrderCategory = Schema.Literals(purchaseOrderCategories);
export type PurchaseOrderCategory = typeof PurchaseOrderCategory.Type;

/** What each type gets unless the order says otherwise. */
export const DEFAULT_PURCHASE_CATEGORY: Record<PurchaseOrderType, PurchaseOrderCategory> = {
  board: "raw_material",
  sundry: "sundries",
  stocked_product: "bought_in",
  back_to_back: "bought_in",
  tooling: "sundries",
};

/** `complete` once every line is complete or cancelled. */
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
 * `blank`: no address printed on the PO (OrderlineBOX `podeladdress` B), for a delivery arranged
 * with the supplier some other way.
 */
export const PurchaseDeliverTo = Schema.Literals(["company", "customer", "blank"]);
export type PurchaseDeliverTo = typeof PurchaseDeliverTo.Type;

/**
 * How far, in percent of the ordered quantity, a delivery may differ from a PO line before goods-in
 * treats it as a problem (go-live questionnaire U14 and U9). Over: received after a warning up to
 * this much; more is refused (`OverReceiptRefused`), except on roll lines. Short: a line closed
 * more than this short is flagged to ask for the rest. Each supplier sets its own
 * (`Supplier.boardTolerancePct`); this is the default.
 */
export const RECEIPT_TOLERANCE_PCT = 10;

/**
 * Chipboard rolls are bought by weight and arrive whole, so a full roll often lands well over the
 * order: they take the same confirmation as any over-receipt and are flagged, never refused
 * (docs/departures.md, "Whole rolls can be received over the PO tolerance").
 */
export const refusesBeyondOverReceiptTolerance = (priceBasis: PurchasePriceBasis) =>
  priceBasis !== "per_ton";

/** Quantities are kept to 2 decimals. */
const QUANTITY_EPSILON = 0.005;

/** In total. */
export const maxReceivableQty = (ordered: number, tolerancePct = RECEIPT_TOLERANCE_PCT) =>
  Math.round(ordered * (100 + tolerancePct)) / 100;

export const isOverReceived = (ordered: number, received: number) =>
  received > ordered + QUANTITY_EPSILON;

export const isBeyondOverReceiptTolerance = (
  ordered: number,
  received: number,
  tolerancePct = RECEIPT_TOLERANCE_PCT,
) => received > maxReceivableQty(ordered, tolerancePct) + QUANTITY_EPSILON;

export const isShortBeyondTolerance = (
  ordered: number,
  received: number,
  tolerancePct = RECEIPT_TOLERANCE_PCT,
) => received < Math.round(ordered * (100 - tolerancePct)) / 100 - QUANTITY_EPSILON;

/**
 * Why a PO line needs following up. `short`: closed more than the tolerance short. `returned`: sent
 * back for credit (`returnToSupplier`). `wrong_goods`: board of another size or grade than ordered.
 * `billed_not_received`: it goes by itself once the goods come.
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

/** What to ask the supplier: short, the rest; all others, credit. */
export const PurchaseFollowUpAction = Schema.Literals(["ask_for_credit", "ask_to_send_rest"]);
export type PurchaseFollowUpAction = typeof PurchaseFollowUpAction.Type;

/** Something to take up with the supplier, open until staff clear it. */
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
  /** On roll lines the quantities are pounds. */
  priceBasis: PurchasePriceBasis,
  /** `null` when the line was closed from the order. */
  grnNo: Schema.NullOr(PositiveInt),
  /** To accept its sheets by (`acceptReceivedBoard`). */
  grnLineId: Schema.NullOr(RowId),
  /**
   * Sheets not what was ordered: they count for no job until somebody accepts them. 0 for every
   * other follow-up.
   */
  setAsideSheets: Schema.Number,
  reason: PurchaseFollowUpReason,
  action: PurchaseFollowUpAction,
  /** Damaged, over the ordered quantity, or still to come. */
  quantity: Schema.Number,
  /**
   * What the supplier billed for goods returned or not received, to credit; `null` for any other
   * follow-up, for goods not billed, and without `costs.view`.
   */
  creditValue: Schema.NullOr(Schema.Number),
  note: Schema.String,
  raisedAt: Schema.Date,
  raisedBy: Schema.NullOr(Schema.String),
  clearedAt: Schema.NullOr(Schema.Date),
  clearedBy: Schema.NullOr(Schema.String),
  clearNote: Schema.String,
}) {}

/** Never raised for roll lines (`refusesBeyondOverReceiptTolerance`). */
export class OverReceiptRefused extends Schema.TaggedError<OverReceiptRefused>()(
  "OverReceiptRefused",
  {
    poLineId: RowId,
    lineNo: PositiveInt,
    ordered: Schema.Number,
    /** Before this receipt. */
    alreadyReceived: Schema.Number,
    receiving: Schema.Number,
    /** In total. */
    maxQuantity: Schema.Number,
    tolerancePct: Schema.Number,
    message: Schema.String,
  },
) {}

/** Its current, approved CAD or artwork (Trello card 114). */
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
 * A steel die or a set of print plates (Trello card 69). Receiving it creates or updates the
 * register record and names it on the line's items (docs/departures.md, "Dies and plates have their
 * own PO").
 */
export class PurchaseOrderLineTooling extends Schema.Class<PurchaseOrderLineTooling>(
  "PurchaseOrderLineTooling",
)({
  kind: ToolingKind,
  /** Picked for a replacement or spare, else the record receipt made. */
  toolingId: Schema.NullOr(RowId),
  /** "" until it is known. */
  number: Schema.String,
  /**
   * The line sends the tool out for repair (Trello card 105). Receiving it clears the tool's repair
   * flag.
   */
  repair: Schema.Boolean,
  dieType: Schema.NullOr(DieType),
  dieTypeName: Schema.NullOr(Schema.String),
  /** Plates only. */
  colours: Schema.Array(Schema.String),
  specNos: Schema.Array(ItemNo),
  /** The tooling-to-order proposals the line fills. */
  needIds: Schema.Array(RowId),
  /**
   * The die or plate charges on the quotes behind those proposals, in the home currency. `null`
   * when the line fills none, and without `costs.view`.
   */
  charge: Schema.NullOr(Schema.Number),
  /** Blanks cut per sheet; 0 when not given, as is every size here. */
  numberUp: NonNegativeInt,
  /** The die size, or the plates' print size. */
  width16ths: Sixteenths,
  length16ths: Sixteenths,
  /** The press sheet the die runs on. */
  sheetWidth16ths: Sixteenths,
  sheetLength16ths: Sixteenths,
  /** The die's board grade and flute, "32ECT C"; "" when not given. */
  board: Schema.String,
  /**
   * The current, approved CAD or artwork for this line (or for the whole PO). A die or plate PO
   * should not go out without one.
   */
  drawing: Schema.NullOr(PurchaseOrderLineDrawing),
  /** Where the tool is kept now; null for a new one. */
  toolLocation: Schema.NullOr(Schema.String),
  /** The tool matches the CAD or artwork; null until it was received. */
  matches: Schema.NullOr(Schema.Boolean),
  /** What did not match. */
  checkNote: Schema.String,
}) {}

/** Item numbers are given without a version. */
export const ToolingLineInput = Schema.Struct({
  kind: ToolingKind,
  /** A replacement or spare: the register record it replaces or doubles. */
  toolingId: Schema.optionalKey(Schema.NullOr(RowId)),
  /**
   * Repairs the tool instead (Trello card 105). Omitted when a line is changed, it stays as it was.
   */
  repair: Schema.optionalKey(Schema.Boolean),
  /**
   * Blank while the maker has not given one. Ignored with `toolingId`. A die added with none for a
   * need takes the number its item has, when no die in use has it.
   */
  number: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(30))),
  dieType: Schema.optionalKey(Schema.NullOr(DieType)),
  colours: Schema.optionalKey(ToolingColours),
  specNos: Schema.optionalKey(Schema.Array(ItemNo).check(Schema.isMaxLength(50))),
  /** `listToolingNeeds`. */
  needIds: Schema.optionalKey(Schema.Array(RowId).check(Schema.isMaxLength(50))),
  /**
   * What the maker needs to know (Trello card 114). Left out when a line is added, each is filled
   * in from its first item (dies only); left out when a line is changed, it keeps what it was.
   */
  numberUp: Schema.optionalKey(NonNegativeInt.check(atMost("few"))),
  width16ths: Schema.optionalKey(Sixteenths.check(atMost("sixteenths"))),
  length16ths: Schema.optionalKey(Sixteenths.check(atMost("sixteenths"))),
  sheetWidth16ths: Schema.optionalKey(Sixteenths.check(atMost("sixteenths"))),
  sheetLength16ths: Schema.optionalKey(Sixteenths.check(atMost("sixteenths"))),
  board: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(60))),
});
export type ToolingLineInput = typeof ToolingLineInput.Type;

/**
 * What the receiver checks when a die or plate set arrives (Trello card 114). A tool that does not
 * match its CAD or artwork is still received, and flagged as needing repair with the note, so jobs
 * that need it show a warning.
 */
export const ToolingReceiptInput = Schema.Struct({
  /** As marked on it; needed when the line has none. */
  number: Schema.optionalKey(ToolingNumber),
  /** "Shelf 12 B". Required unless the line is a repair. */
  location: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(60))),
  matches: Schema.Boolean,
  note: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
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
  /** `null` without `costs.view`, as is every amount here. */
  price: Schema.NullOr(Schema.Number),
  priceBasis: PurchasePriceBasis,
  sheetFt2: Schema.NullOr(Schema.Number),
  /** Roll lines: inches, and lb per MSF. */
  rollWidthIn: Schema.NullOr(Schema.Number),
  lbPerMsf: Schema.NullOr(Schema.Number),
  discountPct: Schema.Number,
  dueOn: Schema.NullOr(IsoDate),
  /** The ETA the supplier last gave, else the day our collection trip fetches it, else `dueOn`. */
  expectedOn: Schema.NullOr(IsoDate),
  /**
   * On an order read whole, board still to come for a job that waits for it: the day the job's
   * first step still to do is planned (see `arrivesAfterRun`). Null or absent on every other line.
   */
  runsOn: Schema.optionalKey(Schema.NullOr(IsoDate)),
  worksOrderNo: Schema.NullOr(Schema.Int),
  salesOrderLineId: Schema.NullOr(RowId),
  /** Subcontract lines (Outwork.ts): the job step the line pays for. */
  jobOperationId: Schema.NullOr(RowId),
  jobOperationSeq: Schema.NullOr(Schema.Int),
  /** Outwork sent to the supplier, net of corrections. */
  sentQty: Schema.Number,
  receivedQty: Schema.Number,
  /** 0 once the line is complete or cancelled. */
  outstandingQty: Schema.Number,
  status: PurchaseOrderLineStatus,
  completedAt: Schema.NullOr(Schema.Date),
  /** After discount. */
  value: Schema.NullOr(Schema.Number),
  /**
   * In the home currency; `null` when the PO has no rate (a home-currency PO, or a rate not
   * entered).
   */
  localPrice: Schema.NullOr(Schema.Number),
  localValue: Schema.NullOr(Schema.Number),
  /** Sundry lines: what the cost is charged to (free text, blank for none). */
  expenseDepartment: Schema.String,
  expenseCostCentre: Schema.String,
  expenseNominal: Schema.String,
  /** Bought-in lines; `supplierRef` is the supplier's own part reference. */
  packSize: Schema.NullOr(Schema.Number),
  supplierRef: Schema.String,
  /** Of the line's item: what it comes in on unless the receiver says otherwise. */
  palletQty: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  /**
   * The linerboard combination the mill is to make the sheets from: the item's own for this grade,
   * else the board grade's. Null when neither has one, and on every other line.
   */
  boardCombination: Schema.NullOr(BoardCombination),
  /**
   * Board lines for a job: the item's mill scores (as `Spec.millScores16ths`) when the line was
   * raised.
   */
  millScores16ths: Schema.Array(Schema.Int),
  /**
   * Whether the sheets are ordered with those scores (OrderlineBOX's "Scores?" tick); the PO prints
   * "No mill scores" when not. Means nothing when `millScores16ths` is empty.
   */
  withMillScores: Schema.Boolean,
  tooling: Schema.NullOr(PurchaseOrderLineTooling),
  /**
   * The customer's item the sheets are for; null for stock sheets and on every other line. Its
   * disguised code goes after the PO number on the supplier's copy (`poLineItemCode`, Trello card
   * 120).
   */
  itemNo: Schema.NullOr(Schema.String),
  /**
   * The item code the line went to the supplier with: "" when it went without one, null while not
   * sent from RL One.
   */
  sentItemCode: Schema.NullOr(Schema.String),
};

export class PurchaseOrderLine extends Schema.Class<PurchaseOrderLine>("PurchaseOrderLine")(
  purchaseOrderLineFields,
) {}

/** With its order's header fields, for the order book and chase lists. */
export class PurchaseOrderBookLine extends Schema.Class<PurchaseOrderBookLine>(
  "PurchaseOrderBookLine",
)({
  ...purchaseOrderLineFields,
  poType: PurchaseOrderType,
  category: PurchaseOrderCategory,
  /** The line's price and values are in it, bar the `local` ones. */
  currencyCode: Code,
  /**
   * Canadian dollars per one unit of `currencyCode`; null in Canadian dollars or a PO with no rate.
   */
  exchangeRate: Schema.NullOr(Schema.Number),
  supplierCode: Schema.String,
  supplierName: Schema.String,
  supplierPhone: Schema.String,
  /**
   * The ETA the office set from what the supplier said (`etaSet`), else the day our collection trip
   * fetches it, else the due date.
   */
  etaOn: Schema.NullOr(IsoDate),
  etaPart: Schema.NullOr(Schema.Literals(["am", "pm"])),
  etaSet: Schema.Boolean,
  etaConfirmed: Schema.Boolean,
  /** A `buyer` reference code, the supplier's. */
  buyerCode: Schema.NullOr(Schema.String),
  orderDate: IsoDate,
  acknowledgedAt: Schema.NullOr(Schema.Date),
  acknowledgedBy: Schema.NullOr(Schema.String),
  /**
   * What the buyer expects to be invoiced (OrderlineBOX `Value`); `null` when none was entered,
   * which means the line's own value.
   */
  expectedValue: Schema.NullOr(Schema.Number),
  receivedValue: Schema.NullOr(Schema.Number),
  /**
   * Those billing the line (OrderlineBOX `InvNo`, `PCKt008a`) and the credit notes against it,
   * oldest first.
   */
  invoices: Schema.Array(Schema.Struct({ id: RowId, invoiceNo: Schema.String })),
  /** Goods billed ahead of their coming included. */
  invoicedQty: Schema.Number,
  invoicedValue: Schema.NullOr(Schema.Number),
  /**
   * What the credit notes settling a follow-up of the line gave back, above 0, or those naming its
   * PO when it is the only line.
   */
  creditedValue: Schema.NullOr(Schema.Number),
  /** Received and on no supplier invoice. */
  unbilledQty: Schema.Number,
  unbilledValue: Schema.NullOr(Schema.Number),
  /**
   * Not come yet, or sent back and not credited yet. Apart from price differences, received +
   * billed not received = invoiced - credited + unbilled.
   */
  billedNotReceivedQty: Schema.Number,
  billedNotReceivedValue: Schema.NullOr(Schema.Number),
  /** OrderlineBOX "Inv Comp": complete, and every unit received is on a supplier invoice. */
  invoiceComplete: Schema.Boolean,
  /**
   * Whom the line is bought for: through its sales order line or job, the PO's sales order, or the
   * finished part it buys.
   */
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  specNo: Schema.NullOr(ItemNo),
  specVersionNo: Schema.NullOr(Schema.Int),
  /**
   * Its own sales order line (back-to-back), else its job's. `linkedOrderNo` falls back to the PO's
   * sales order.
   */
  linkedOrderNo: Schema.NullOr(Schema.Int),
  linkedOrderLineNo: Schema.NullOr(Schema.Int),
  /** OrderlineBOX "SO Due". */
  linkedDueOn: Schema.NullOr(IsoDate),
  /** The line's, else the order's (OrderlineBOX "Customer Ref"). */
  customerPo: Schema.String,
  /**
   * Still to come: the outstanding quantity over the item's pallet quantity, rounded up. `null`
   * when the item has none.
   */
  pallets: Schema.NullOr(Schema.Int),
  /** Still to come, ft²; `null` when the sheet's or the item's area is not known. */
  areaFt2: Schema.NullOr(Schema.Number),
  /** The collection schedule's (OrderlineBOX On Order / Ready / Collected / Late). */
  collectionStatus: CollectionStatus,
  /** The trip still to collect it, else the last that collected some of it. */
  collectionTripNo: Schema.NullOr(Schema.Int),
  /** `delivery`: a delivery trip collecting it at a collection stop among its drops. */
  collectionTripKind: Schema.NullOr(Schema.Literals(["collection", "delivery"])),
  collectionTripDate: Schema.NullOr(IsoDate),
  /** The trip has collected its part, so what is left can go on another. */
  collectionTripCollected: Schema.Boolean,
  /**
   * The quantity less what it has received or trips have collected, whichever is more; 0 once
   * closed.
   */
  toCollectQty: Schema.Number,
  /**
   * The zone and highlight colour of its collection address's post code (PCKm020): the PO's
   * supplier address, else the supplier's own. null when no entry covers it.
   */
  zoneCode: Schema.NullOr(Schema.String),
  postcodeColour: Schema.NullOr(PostCodeColour),
}) {}

/** `due` has no due date last; `expected` is `etaOn`; `ordered` is the PO's order date. */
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
  /** The supplier's own, from their acknowledgement; "" until entered. */
  supplierOrderNo: Schema.String,
  /** The one it was raised from. */
  supplierRequestNo: Schema.NullOr(PositiveInt),
  orderDate: IsoDate,
  currencyCode: Schema.String,
  /** Home-currency value of one unit of `currencyCode`; `null` when not known or not needed. */
  exchangeRate: Schema.NullOr(Schema.Number),
  notes: Schema.String,
  status: PurchaseOrderStatus,
  createdAt: Schema.Date,
  /** Null for orders imported, or raised before this was kept. */
  createdByName: Schema.NullOr(Schema.String),
  updatedAt: Schema.Date,
  /** The live lines and the charges; `null` without `costs.view`. */
  totalValue: Schema.NullOr(Schema.Number),
  /** Not yet cleared. */
  openFollowUps: Schema.Int,
  /** The supplier's shipping tolerance (`Supplier.boardTolerancePct`). */
  receiptTolerancePct: Schema.Number,
  /**
   * When it was marked printed or sent: OrderlineBOX's `orderslocked`. While set, its header and
   * lines cannot be changed until it is unlocked (`unlockPurchaseOrder`, OrderlineBOX PCKs016).
   * Receiving, completing and cancelling stay open.
   */
  printedAt: Schema.NullOr(Schema.Date),
  printedByName: Schema.NullOr(Schema.String),
  /** The last time, after printing. */
  unlockedAt: Schema.NullOr(Schema.Date),
  unlockedByName: Schema.NullOr(Schema.String),
};

/**
 * `sent` once marked as sent (even if unlocked since); `changed` when it was sent and, still open,
 * no longer asks for the same; `printed` when marked printed from a batch print but never as sent.
 */
export const PurchaseOrderSendState = Schema.Literals(["not_sent", "changed", "printed", "sent"]);
export type PurchaseOrderSendState = typeof PurchaseOrderSendState.Type;

export class PurchaseOrderSummary extends Schema.Class<PurchaseOrderSummary>(
  "PurchaseOrderSummary",
)({
  ...purchaseOrderHeaderFields,
  lineCount: Schema.Int,
  /**
   * Live lines nobody has put a price on, which `totalValue` is without. `null` without
   * `costs.view`.
   */
  noPriceLines: Schema.NullOr(Schema.Int),
  outstanding: Schema.Boolean,
  /**
   * `null` for an order brought over from the old system and never printed or marked sent in RL
   * One.
   */
  sendState: Schema.NullOr(PurchaseOrderSendState),
  lastSentAt: Schema.NullOr(Schema.Date),
}) {}

/** Booked by mistake: it counts for nothing, but is kept. */
const receiptCancelFields = {
  cancelledAt: Schema.NullOr(Schema.Date),
  cancelledByName: Schema.NullOr(Schema.String),
  cancelReason: Schema.String,
};

/**
 * The supplier delivered straight to the customer: the receipt closes its PO lines and can be
 * matched to an invoice, but put nothing into stock.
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
  /** Part of `quantity`. */
  damagedQty: Schema.Number,
  damageNote: Schema.String,
  markComplete: Schema.Boolean,
  /** None for a non-stocked line. */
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

/** What a receipt line's load tags say. */
export class GoodsReceiptTag extends Schema.Class<GoodsReceiptTag>("GoodsReceiptTag")({
  grnLineId: RowId,
  lineNo: PositiveInt,
  partNo: Schema.String,
  description: Schema.String,
  /** Null for general stock. */
  customerName: Schema.NullOr(Schema.String),
  customerRef: Schema.String,
  /** Empty when the goods are for no order. */
  customerPo: Schema.String,
  orderNo: Schema.NullOr(Schema.Int),
  orderLineNo: Schema.NullOr(Schema.Int),
  woNo: Schema.NullOr(Schema.Int),
  /** Inside; 0 when it has none. */
  length16ths: Schema.Int,
  width16ths: Schema.Int,
  depth16ths: Schema.Int,
  bundled: Schema.Boolean,
  bundleQty: Schema.Number,
  pallets: Schema.Array(Schema.Struct({ palletId: RowId, quantity: Schema.Number })),
  /**
   * Board is kept by the sheet, not the pallet, so it has no `pallets`: whoever prints says how
   * many sheets are in a stack.
   */
  sheets: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  /** Board: the item its job makes. */
  forPartNo: Schema.optionalKey(Schema.NullOr(Schema.String)),
}) {}

/**
 * Pallets still in stock, and board. Rolls have none, and neither does a line whose pallets are
 * used up, a cancelled receipt, nor one that went straight to the customer.
 */
export class GoodsReceiptTags extends Schema.Class<GoodsReceiptTags>("GoodsReceiptTags")({
  grnNo: PositiveInt,
  poNo: PositiveInt,
  supplierName: Schema.String,
  receivedOn: IsoDate,
  lines: Schema.Array(GoodsReceiptTag),
}) {}

export const PurchaseOrderSendMethod = Schema.Literals(["email", "phone", "post", "other"]);
export type PurchaseOrderSendMethod = typeof PurchaseOrderSendMethod.Type;

/** As it was when the PO was sent. */
export class PurchaseOrderSentFile extends Schema.Class<PurchaseOrderSentFile>(
  "PurchaseOrderSentFile",
)({
  fileName: Schema.String,
  drawing: Schema.NullOr(AttachmentDrawing),
  revision: Schema.String,
  /** Null for the whole PO. */
  lineNo: Schema.NullOr(Schema.Int),
}) {}

export class PurchaseOrderSend extends Schema.Class<PurchaseOrderSend>("PurchaseOrderSend")({
  id: PositiveInt,
  method: PurchaseOrderSendMethod,
  /** An email address, a name or a number as typed; may be empty. */
  sentTo: Schema.String,
  note: Schema.String,
  sentAt: Schema.Date,
  sentByName: Schema.NullOr(Schema.String),
  /** Every file of the PO but old revisions of a drawing (Trello card 114). */
  files: Schema.Array(PurchaseOrderSentFile),
}) {}

/**
 * What the supplier charges beside the lines (a tariff, freight, a setup), in the PO's currency.
 * Billed once, when a supplier invoice is matched.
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
  /** The supplier invoice that bills it. */
  invoiceId: Schema.NullOr(RowId),
  invoiceNo: Schema.NullOr(Schema.String),
});

export const PurchaseOrderChargeInput = Schema.Struct({
  /** Left out for a new one. */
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
   * When `deliverTo` is `customer`: the address the PO names (`customerDeliveryAddressId`), else
   * where its sales order goes now. Staff without `contacts.view` get its name only.
   */
  customerDeliveryAddress: Schema.NullOr(PrintedAddress),
  /**
   * When the supplier delivers to the customer: their dock takes goods in by it. "" for any other
   * PO, or none given.
   */
  customerPo: Schema.String,
  lines: Schema.Array(PurchaseOrderLine),
  receipts: Schema.Array(GoodsReceiptSummary),
  /** Open first, then cleared. */
  followUps: Schema.Array(PurchaseFollowUp),
  /** Oldest first. */
  sends: Schema.Array(PurchaseOrderSend),
  /** As `PurchaseOrderSummary.sendState`. */
  sendState: Schema.NullOr(PurchaseOrderSendState),
}) {}

/**
 * `job` when any line (not cancelled) is board for a job or a sales order line, or the PO is raised
 * against a sales order; `stock` otherwise.
 */
export const BoardOrderKind = Schema.Literals(["stock", "job"]);
export type BoardOrderKind = typeof BoardOrderKind.Type;

/**
 * One row of "Print board orders". `job`: any live line is for a job or a sales order line, or the
 * PO is raised against a sales order.
 */
export class BoardOrderToPrint extends Schema.Class<BoardOrderToPrint>("BoardOrderToPrint")({
  poNo: PositiveInt,
  kind: BoardOrderKind,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  orderDate: IsoDate,
  /** Null for orders imported, or raised before this was kept. */
  createdByName: Schema.NullOr(Schema.String),
  /** The reader raised it. */
  mine: Schema.Boolean,
  /** Not cancelled. */
  lineCount: Schema.Int,
  /** Rolls, ordered by weight, are left out. */
  sheets: Schema.Number,
  /** Thousands of square feet of board. */
  msf: Schema.Number,
  /** The lines' earliest. */
  dueOn: Schema.NullOr(IsoDate),
  /** Lowest first; empty on a stock order. */
  jobNos: Schema.Array(Schema.Int),
  printedAt: Schema.NullOr(Schema.Date),
  printedByName: Schema.NullOr(Schema.String),
}) {}

/** As "Print board orders" lists. */
export const RECENTLY_PRINTED_BOARD_ORDERS = 50;

/** Defaults come from the part. */
export const NewPurchaseOrderLine = Schema.Struct({
  /**
   * Board PO: a board part or a roll part. Stocked product: a finished part. Sundry: none or an
   * `other` part.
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
  /** Of one sheet; defaults to the part's deckle x chop. */
  sheetFt2: Schema.optionalKey(Positive.check(atMost("quantity"))),
  discountPct: Schema.optionalKey(NonNegative.check(atMost("percent"))),
  dueOn: Schema.optionalKey(IsoDate),
  /** The job board is for; received pallets are allocated to it. Rolls take none. */
  worksOrderNo: Schema.optionalKey(Schema.Int),
  /** Back-to-back lines. */
  salesOrderLineId: Schema.optionalKey(RowId),
  /** Sundry lines only. The nominal defaults to the supplier's default. */
  expenseDepartment: Schema.optionalKey(Schema.String),
  expenseCostCentre: Schema.optionalKey(Schema.String),
  expenseNominal: Schema.optionalKey(Schema.String),
  /**
   * Stocked-product and back-to-back lines only. Stocked-product lines default both, with the price
   * and unit, from `supplier_part_prices`.
   */
  packSize: Schema.optionalKey(Positive.check(atMost("quantity"))),
  supplierRef: Schema.optionalKey(Schema.String),
  /** Order a spec version that is not the latest anyway. */
  acceptOlderVersion: Schema.optionalKey(Schema.Boolean),
  /** Tooling lines only, and required on them. */
  tooling: Schema.optionalKey(ToolingLineInput),
  /** Order the sheets with the item's mill scores (the default) or plain. */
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
   * Close the line even if less arrived. More than the supplier's tolerance short, it is flagged to
   * ask for the rest.
   */
  markComplete: Schema.optionalKey(Schema.Boolean),
  /**
   * Needed whenever the line would receive more than ordered. Up to the supplier's tolerance over
   * is flagged to ask for credit; more is refused, except on roll lines.
   */
  acceptOverReceipt: Schema.optionalKey(Schema.Boolean),
  /**
   * Confirms receiving against a complete line (OrderlineBOX "ITEM ALREADY COMPLETE - RECEIVE ARE
   * YOU SURE?"). It stays complete; anything above its ordered quantity is an over-receipt as
   * usual.
   */
  acceptCompleteLine: Schema.optionalKey(Schema.Boolean),
  /** Of `quantity`; flags the line to ask for credit. */
  damagedQty: Schema.optionalKey(Positive.check(atMost("quantity"))),
  damageNote: Schema.optionalKey(Schema.String),
  /**
   * Board lines only: the sheets are another size or grade, and this is what came. They go into
   * stock set aside until somebody accepts them (`acceptReceivedBoard`). Flags the line to ask for
   * credit.
   */
  notAsOrdered: Schema.optionalKey(Schema.String),
  /**
   * Must add up to the quantity. Left out, an item with a pallet quantity comes in on full pallets
   * and one for the rest; anything else on one pallet.
   */
  pallets: Schema.optionalKey(Schema.Array(GoodsReceiptPalletInput)),
  /**
   * For each pallet that names no location of its own; left out, the main warehouse. Not for board,
   * or lines never stocked.
   */
  locationCode: Schema.optionalKey(Code),
  /** Tooling lines only, and required on them. */
  tooling: Schema.optionalKey(ToolingReceiptInput),
});

/**
 * OrderlineBOX's "THIS IS NOT LATEST VERSION - USE LATEST INSTEAD??". Pass `acceptOlderVersion` to
 * order it anyway, or order `latestPartId` (null when the latest version has no part yet).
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
 * A finished part whose spec version is bought in to receive to stock, or a stocked "Other" part,
 * with what the given supplier charges for it.
 */
export class PurchasablePart extends Schema.Class<PurchasablePart>("PurchasablePart")({
  partId: RowId,
  partNo: Schema.String,
  description: Schema.String,
  customerCode: Schema.NullOr(Schema.String),
  /** `null` for a stocked "Other" part (tape, wrap). */
  specNo: Schema.NullOr(ItemNo),
  versionNo: Schema.NullOr(Schema.Int),
  latestVersionNo: Schema.NullOr(Schema.Int),
  unitCode: Schema.String,
  /** `null` when none is on file, or without `costs.view`. */
  supplierPrice: Schema.NullOr(Schema.Number),
  /** True even when the price itself is hidden. */
  hasSupplierPrice: Schema.Boolean,
  supplierUnitCode: Schema.NullOr(Schema.String),
  packSize: Schema.NullOr(Schema.Number),
  supplierRef: Schema.String,
}) {}

export class SupplierPartPrice extends Schema.Class<SupplierPartPrice>("SupplierPartPrice")({
  id: RowId,
  supplierCode: Schema.String,
  partId: RowId,
  partNo: Schema.String,
  description: Schema.String,
  /** Per `unitCode`; `null` without `costs.view`. */
  price: Schema.NullOr(Schema.Number),
  unitCode: Schema.String,
  packSize: Schema.NullOr(Schema.Number),
  supplierRef: Schema.String,
  updatedAt: Schema.Date,
}) {}

/**
 * A roll a won chipboard partition or sheeter quote needs: the engine's roll lines for one quantity
 * break, grouped by grade and roll width.
 */
export class RollNeed extends Schema.Class<RollNeed>("RollNeed")({
  grade: Schema.String,
  rollWidthIn: Schema.Number,
  /** ["Long pieces"]. */
  pieces: Schema.Array(Schema.String),
  sheets: Schema.Number,
  linFt: Schema.Number,
  msf: Schema.Number,
  /** The roll part's, else the quote's rates'. */
  lbPerMsf: Schema.Number,
  lbs: Schema.Number,
  tons: Schema.Number,
  /** CAD, from the partition rates or the sheeter quote. */
  quotedPerTon: Schema.Number,
  /** `null` = raising the PO adds one. */
  partId: Schema.NullOr(RowId),
  partNo: Schema.NullOr(Schema.String),
  /** In lb; 0 without a part. */
  freeLbs: Schema.Number,
  onOrderLbs: Schema.Number,
}) {}

export class RollNeedsBreak extends Schema.Class<RollNeedsBreak>("RollNeedsBreak")({
  seq: PositiveInt,
  quantity: Schema.Number,
}) {}

export class RollNeeds extends Schema.Class<RollNeeds>("RollNeeds")({
  quoteNo: PositiveInt,
  quoteReference: Schema.String,
  specNo: Schema.NullOr(ItemNo),
  salesOrderNo: Schema.NullOr(PositiveInt),
  /** The break the rolls are for; `breaks` has every one that could be chosen instead. */
  breakSeq: PositiveInt,
  quantity: Schema.Number,
  breaks: Schema.Array(RollNeedsBreak),
  rolls: Schema.Array(RollNeed),
}) {}

/** The quote, or the spec it was converted to. */
const RollSource = {
  quoteNo: Schema.optionalKey(PositiveInt),
  specNo: Schema.optionalKey(ItemNo),
  /** Defaults to the break that was ordered, else the first. */
  breakSeq: Schema.optionalKey(PositiveInt),
};

// Job board proposals (go-live questionnaire U1 and U2; BoardOrder.ts)

export const BoardHintKindSchema = Schema.Literals([
  "no_price",
  "below_minimum",
  "price_break",
  "cheaper_supplier",
  "stock_sheet",
  "tolerance",
]);

/** Never applied by itself. */
export class BoardProposalHint extends Schema.Class<BoardProposalHint>("BoardProposalHint")({
  kind: BoardHintKindSchema,
  message: Schema.String,
  /** If the buyer takes the hint, as is `supplierCode`. */
  quantity: Schema.NullOr(Schema.Number),
  supplierCode: Schema.NullOr(Schema.String),
  /** In CAD, against the line as proposed (negative: it costs more). */
  saving: Schema.NullOr(Schema.Number),
  /** The stock board part to use instead. */
  partId: Schema.NullOr(RowId),
}) {}

export class BoardPriceBandRow extends Schema.Class<BoardPriceBandRow>("BoardPriceBandRow")({
  fromFt2: Schema.Number,
  toFt2: Schema.Number,
  pricePerMsf: Schema.Number,
}) {}

/** One that sells the job's grade. */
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
  /** The supplier's own, which every price here is in. */
  currencyCode: Schema.String,
  /** CAD per one unit of `currencyCode` today. */
  exchangeRate: Schema.NullOr(Schema.Number),
  bands: Schema.Array(BoardPriceBandRow),
  minMsf: Schema.Number,
  smallOrderPremium: Schema.NullOr(Schema.Number),
  tolerancePct: Schema.Number,
  /** For the proposed sheets; null without a price. */
  pricePerMsf: Schema.NullOr(Schema.Number),
  value: Schema.NullOr(Schema.Number),
  /** The board price book `bands` were read from; absent when they are the supplier's own. */
  priceBook: Schema.optionalKey(Schema.String),
  /** Linked to the supplier (Setup > Board prices). */
  priceBookCode: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** With no price on file for the grade. */
  lastPaid: Schema.optionalKey(
    Schema.Struct({ pricePerMsf: Schema.Number, poNo: PositiveInt, on: IsoDate }),
  ),
}) {}

/** Of the job's grade, with free stock. */
export class BoardStockOption extends Schema.Class<BoardStockOption>("BoardStockOption")({
  partId: RowId,
  partNo: Schema.String,
  /** Inches. */
  sheetW: Schema.Number,
  sheetL: Schema.Number,
  onHand: Schema.Number,
  unitCost: Schema.Number,
  /** Tracked trim (`moveToTrim`) at $0, listed first so planning uses it before full board. */
  isTrim: Schema.Boolean,
}) {}

/** 1, 2 for the spec's second component's blank, or `INNER_SLEEVE_COMPONENT`. */
export const BoardComponent = Schema.Literals([1, 2, 3]);
export type BoardComponent = typeof BoardComponent.Type;

/** Of a laminated item. */
export const INNER_SLEEVE_COMPONENT = 3 as const;

/** A job to buy for, after its number. */
const jobToBuyFor = {
  salesOrderNo: Schema.NullOr(Schema.Int),
  /** The line's, or the order's. */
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
};

/**
 * The board PO line RL One proposes for a job short of corrugated sheets: the spec's sheet size,
 * the sheets needed less those covered (on order, held or issued), from the spec's board supplier
 * (else the cheapest that sells the grade). A job with some board is proposed as a top-up once it
 * is short by more than the supplier's tolerance.
 *
 * A spec's second component (OrderlineBOX `dimwidth2`, `nodecal2`) has a proposal of its own, on
 * the spec's grade and supplier; only board of its sheet size covers it. So has a laminated job's
 * inner sleeve when it is bought for the job, on the sleeve's grade and supplier: one sheet a box
 * (`innerSleeveOf`). Board of the sleeve's grade covers it (of its sheet size only when that is
 * also the outer's grade), and not the outer.
 */
export class BoardProposal extends Schema.Class<BoardProposal>("BoardProposal")({
  worksOrderNo: Schema.Int,
  /** A job and its component identify the proposal. */
  component: BoardComponent,
  ...jobToBuyFor,
  /** The order line's, else the job's for a job with no order. */
  customerDueOn: IsoDate,
  /**
   * "Board needed by", as on Board decisions: the date the order was entered with, else the day of
   * the job's first planned step not done yet, else an estimate: `PlanningSettings.boardLeadDays`
   * of the plant's working days before `customerDueOn`.
   */
  requiredBy: IsoDate,
  /** `requiredBy` is the estimate. */
  requiredByEstimated: Schema.Boolean,
  /** The day the job's first step still to do is planned (`arrivesAfterRun`). */
  runsOn: Schema.NullOr(IsoDate),
  materialId: RowId,
  grade: Schema.String,
  fluteCode: Schema.NullOr(Schema.String),
  /** Inches; `rotate`: it may turn on a stock sheet (die cut). */
  blankW: Schema.Number,
  blankL: Schema.Number,
  rotate: Schema.Boolean,
  /**
   * So a partition's sheets can be checked and another laid out (first component only); null for a
   * box, or with no piece list on file.
   */
  partition: Schema.NullOr(SpecPartition),
  numberUp: Schema.Int,
  sheetDeckle16ths: Schema.Int,
  sheetChop16ths: Schema.Int,
  sheetFt2: Schema.Number,
  /**
   * What the sheet can be ordered with; empty for an inner sleeve, or when the item records none.
   */
  millScores16ths: Schema.Array(Schema.Int),
  /** Of this grade and size; raising the PO adds it if there is none. */
  boardPartId: Schema.NullOr(RowId),
  boardPartNo: Schema.NullOr(Schema.String),
  /** Quantity x its pieces a box / number up, rounded up. No waste allowance. */
  neededSheets: Schema.Int,
  /**
   * Still to come on the job's PO lines, on pallets held for it, and issued to it (net of returns).
   * With a second component, board of its sheet size is its and the rest the first's; when both
   * sheets are one size, the first takes what it needs and the second the remainder.
   */
  orderedSheets: Schema.Number,
  heldSheets: Schema.Number,
  issuedSheets: Schema.Number,
  /**
   * Free sheets of exactly this grade and size, left over from other jobs, that make up what is
   * short: not stock sheets or trim, nor sheets a job higher on the list takes. Raising the PO
   * holds them for the job, as `holdFreeBoardForJob` does.
   */
  freeSheets: Schema.Int,
  /**
   * The needed sheets less those covered and `freeSheets`. 0 when the free sheets cover the rest
   * (within the supplier's tolerance): hold them instead.
   */
  sheets: Schema.Int,
  /** What those sheets are for (two a box for a two-piece box). */
  shortBlanks: Schema.Number,
  msf: Schema.Number,
  supplierCode: Schema.NullOr(Schema.String),
  pricePerMsf: Schema.NullOr(Schema.Number),
  value: Schema.NullOr(Schema.Number),
  suppliers: Schema.Array(BoardSupplierOption),
  stockSheets: Schema.Array(BoardStockOption),
  hints: Schema.Array(BoardProposalHint),
  /**
   * The stock sheets already decided for the job, when they make too few: the proposal is for the
   * blanks they leave.
   */
  stockDecided: Schema.NullOr(
    Schema.Struct({
      partNo: Schema.String,
      sheets: Schema.Number,
      blanks: Schema.Number,
    }),
  ),
  /** Came for the job but not what was ordered, and what the receiver wrote. */
  setAside: Schema.NullOr(Schema.Struct({ sheets: Schema.Number, note: Schema.String })),
  /** Why it cannot be ordered from here yet. */
  problem: Schema.NullOr(Schema.String),
}) {}

/** Made from corrugated board, but its spec names none, so Board to order cannot propose any. */
export class JobWithoutBoard extends Schema.Class<JobWithoutBoard>("JobWithoutBoard")({
  worksOrderNo: Schema.Int,
  ...jobToBuyFor,
}) {}

export const BackToBackLineInput = Schema.Struct({
  specNo: ItemNo,
  /** Defaults to the latest. */
  versionNo: Schema.optionalKey(PositiveInt),
  quantity: Positive.check(atMost("quantity")),
  /** Omit to take the customer's price on file. */
  sellPrice: Schema.optionalKey(NonNegative.check(atMost("price"))),
  dueOn: IsoDate,
  /** Default: the customer's due date. */
  requiredBy: Schema.optionalKey(IsoDate),
  /** Per `unitCode`; defaults to the supplier's price on file. */
  supplierPrice: Schema.optionalKey(NonNegative.check(atMost("price"))),
  /** Defaults to the supplier's unit on file, else each (EAC). */
  unitCode: Schema.optionalKey(Code),
  /** Defaults to the one on file. */
  supplierRef: Schema.optionalKey(Schema.String),
  /** Defaults to the order's. */
  customerPo: Schema.optionalKey(Schema.String),
  description: Schema.optionalKey(Schema.String),
});

/**
 * A sales order for the customer and the supplier's PO (40xxx) for the same items, line for line,
 * made together or not at all (OrderlineBOX `PCKt018`).
 */
export const EnterBackToBackOrderInput = Schema.Struct({
  customerCode: AccountCode,
  customerPo: Schema.optionalKey(Schema.String),
  orderDate: Schema.optionalKey(IsoDate),
  /** Null or omitted: the account's own. */
  deliveryAddressId: Schema.optionalKey(Schema.NullOr(RowId)),
  supplierCode: AccountCode,
  /** Default `company`. `customer`: where the order goes. */
  deliverTo: Schema.optionalKey(PurchaseDeliverTo),
  notes: Schema.optionalKey(Schema.String),
  lines: Schema.NonEmptyArray(BackToBackLineInput).check(Schema.isMaxLength(99)),
});
export type EnterBackToBackOrderInput = typeof EnterBackToBackOrderInput.Type;

/** Nothing was saved. */
export class BackToBackLineRefused extends Schema.TaggedError<BackToBackLineRefused>()(
  "BackToBackLineRefused",
  {
    /** From 1. */
    line: PositiveInt,
    message: Schema.String,
  },
) {}

export class BackToBackOrder extends Schema.Class<BackToBackOrder>("BackToBackOrder")({
  salesOrderNo: PositiveInt,
  purchaseOrder: PurchaseOrder,
}) {}

/** As the buyer reviewed it. */
export const ConfirmedBoardLine = Schema.Struct({
  worksOrderNo: Schema.Int,
  /** Defaults to 1. */
  component: Schema.optionalKey(BoardComponent),
  supplierCode: AccountCode,
  quantity: PositiveInt.check(atMost("quantity")),
  /** Defaults to the supplier's price for the area ordered. */
  pricePerMsf: Schema.optionalKey(NonNegative.check(atMost("price"))),
  /** Defaults to the proposal's required-by date. */
  dueOn: Schema.optionalKey(IsoDate),
  /** Order the sheets with the proposal's mill scores (the default) or plain. */
  withMillScores: Schema.optionalKey(Schema.Boolean),
});
export type ConfirmedBoardLine = typeof ConfirmedBoardLine.Type;

/**
 * The PO line RL One proposes for a bought-in component a kit job is short of: the quantity neither
 * used, held nor on order for the kit, on the terms, from the supplier and at the cost entered on
 * the kit's spec, its one-time set-up spread over the line (`kitPartPriceEach`).
 */
export class KitPartProposal extends Schema.Class<KitPartProposal>("KitPartProposal")({
  kitWoNo: Schema.Int,
  salesOrderNo: Schema.NullOr(Schema.Int),
  /** The line's, or the order's. */
  customerPo: Schema.String,
  lineNo: Schema.NullOr(Schema.Int),
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  kitPartNo: Schema.String,
  kitDescription: Schema.String,
  partId: RowId,
  partNo: Schema.String,
  description: Schema.String,
  kitQuantity: Schema.Number,
  qtyPerKit: Schema.Number,
  requiredQty: Schema.Number,
  /** What to order. */
  quantity: Schema.Number,
  /** The kit job's first planned operation, else its due date. */
  requiredBy: IsoDate,
  /**
   * In the supplier's currency: its price on file, else the cost on the kit's spec, converted from
   * CAD.
   */
  supplierCode: Schema.NullOr(Schema.String),
  unitCost: Schema.NullOr(Schema.Number),
  currencyCode: Schema.String,
  exchangeRate: Schema.NullOr(Schema.Number),
  /** On the kit's spec: fewest sold (0 for none), overs %, set-up (CAD). */
  moq: NonNegative,
  oversPct: NonNegative,
  setupCost: NonNegative,
}) {}

/**
 * The shortfall plus the part's overs %, rounded up, and at least its minimum order. 0 when not
 * short.
 */
export const kitPartBuyQty = (
  short: number,
  terms: { readonly moq: number; readonly oversPct: number },
): number =>
  short <= 0
    ? 0
    : Math.max(Math.round(terms.moq), Math.ceil(short * (1 + terms.oversPct / 100) - 1e-9));

/**
 * In the currency of the supplier (`to`): the unit cost plus its set-up spread over the line. Null
 * when the part has no cost, or there is no rate for that currency.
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

/** As the buyer reviewed it. */
export const ConfirmedKitPartLine = Schema.Struct({
  kitWoNo: Schema.Int,
  partId: RowId,
  supplierCode: AccountCode,
  /** May be rounded up to what the supplier sells; what the kits leave over becomes free stock. */
  quantity: Positive.check(atMost("quantity")),
  /**
   * Each, in the supplier's currency; defaults to `kitPartPriceEach`, and is needed when that comes
   * to nothing.
   */
  price: Schema.optionalKey(NonNegative.check(atMost("price"))),
  /** Defaults to the proposal's required-by date. */
  dueOn: Schema.optionalKey(IsoDate),
});
export type ConfirmedKitPartLine = typeof ConfirmedKitPartLine.Type;

/** `part_received` is open with goods in. */
export const PurchaseOrderListStatus = PurchaseOrderLineStatus;
export type PurchaseOrderListStatus = typeof PurchaseOrderListStatus.Type;

/** On the server. */
export const purchaseOrderSorts = ["poNo", "supplier", "type", "orderDate"] as const;

/** Newest order number first unless `sort` says otherwise. */
export const PagePurchaseOrdersInput = Schema.Struct({
  supplierCode: Schema.optionalKey(AccountCode),
  /** In the PO number, supplier code or name. */
  search: Schema.optionalKey(Schema.String),
  types: Schema.optionalKey(Schema.Array(PurchaseOrderType)),
  statuses: Schema.optionalKey(Schema.Array(PurchaseOrderListStatus)),
  /** Orders from the old system match none. */
  sendStates: Schema.optionalKey(Schema.Array(PurchaseOrderSendState)),
  outstandingOnly: Schema.optionalKey(Schema.Boolean),
  sort: Schema.optionalKey(ListSort(purchaseOrderSorts)),
  ...PageRequest,
});
export type PagePurchaseOrdersInput = typeof PagePurchaseOrdersInput.Type;

const purchaseOrderLineFilters = {
  supplierCode: Schema.optionalKey(AccountCode),
  buyerCode: Schema.optionalKey(Code),
  poNo: Schema.optionalKey(PositiveInt),
  type: Schema.optionalKey(PurchaseOrderType),
  category: Schema.optionalKey(PurchaseOrderCategory),
  partId: Schema.optionalKey(RowId),
  worksOrderNo: Schema.optionalKey(Schema.Int),
  /** For a line or job of it, or on a PO raised for it. */
  salesOrderNo: Schema.optionalKey(Schema.Int),
  status: Schema.optionalKey(PurchaseOrderLineStatus),
  outstandingOnly: Schema.optionalKey(Schema.Boolean),
  dueFrom: Schema.optionalKey(IsoDate),
  dueTo: Schema.optionalKey(IsoDate),
  /** `etaOn`, inclusive. */
  expectedFrom: Schema.optionalKey(IsoDate),
  expectedTo: Schema.optionalKey(IsoDate),
  orderedFrom: Schema.optionalKey(IsoDate),
  orderedTo: Schema.optionalKey(IsoDate),
  /** Of open and part-received lines. */
  unacknowledgedOnly: Schema.optionalKey(Schema.Boolean),
  /** The collection schedule's. */
  collectionStatuses: Schema.optionalKey(Schema.Array(CollectionStatus)),
  /** Default `due`. */
  sortBy: Schema.optionalKey(PurchaseOrderLineSort),
};

const listStaleBoardOrderLinesFilters = {
  orderedBefore: IsoDate,
  customerFrom: Schema.optionalKey(AccountCode),
  customerTo: Schema.optionalKey(AccountCode),
};

const listPurchaseFollowUpsFilters = {
  poNo: Schema.optionalKey(PositiveInt),
  supplierCode: Schema.optionalKey(AccountCode),
  openOnly: Schema.optionalKey(Schema.Boolean),
};

const listGoodsReceiptsFilters = {
  poNo: Schema.optionalKey(PositiveInt),
  supplierCode: Schema.optionalKey(AccountCode),
  partId: Schema.optionalKey(RowId),
  receivedFrom: Schema.optionalKey(IsoDate),
  receivedTo: Schema.optionalKey(IsoDate),
};

export class PurchasingRpcs extends RpcGroup.make(
  Rpc.make("listPurchaseOrders", {
    payload: {
      supplierCode: Schema.optionalKey(AccountCode),
      type: Schema.optionalKey(PurchaseOrderType),
      category: Schema.optionalKey(PurchaseOrderCategory),
      status: Schema.optionalKey(PurchaseOrderStatus),
      outstandingOnly: Schema.optionalKey(Schema.Boolean),
      salesOrderNo: Schema.optionalKey(Schema.Int),
      orderedFrom: Schema.optionalKey(IsoDate),
      orderedTo: Schema.optionalKey(IsoDate),
      ...Paging,
    },
    success: Schema.Array(PurchaseOrderSummary),
  }),
  Rpc.make("pagePurchaseOrders", {
    payload: PagePurchaseOrdersInput,
    success: ListPage(PurchaseOrderSummary),
  }),
  Rpc.make("listPurchaseOrderLines", {
    payload: { ...purchaseOrderLineFilters, ...Paging },
    success: Schema.Array(PurchaseOrderBookLine),
  }),
  Rpc.make("pagePurchaseOrderLines", {
    payload: { ...purchaseOrderLineFilters, ...PageRequest },
    success: ListPage(PurchaseOrderBookLine),
  }),
  /** OrderlineBOX `OrderAckn`. */
  Rpc.make("setPurchaseOrderLineAcknowledged", {
    payload: { id: RowId, acknowledged: Schema.Boolean },
    success: PurchaseOrderBookLine,
    error: NotFound,
  }),
  /** Null clears it. A cost: the handler also needs `costs.view`. */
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
       * Where it goes when delivering to the customer. A back-to-back PO may leave it out to go
       * wherever its sales order goes, and must not name another customer's; any other PO must give
       * it.
       */
      customerDeliveryAddressId: Schema.optionalKey(RowId),
      /**
       * Back-to-back: defaults to the sales order of the first line. Sundry: the one it is bought
       * for (OrderlineBOX `manorder`), which must exist.
       */
      salesOrderNo: Schema.optionalKey(Schema.Int),
      orderDate: Schema.optionalKey(IsoDate),
      /** Defaults to the supplier's. */
      currencyCode: Schema.optionalKey(Code),
      /** Home-currency value of one unit of the PO's currency. */
      exchangeRate: Schema.optionalKey(Positive.check(atMost("exchangeRate"))),
      notes: Schema.optionalKey(Schema.String),
      lines: Schema.optionalKey(Schema.Array(NewPurchaseOrderLine)),
    },
    success: PurchaseOrder,
    error: Schema.Union([...PurchaseRefusals, NotLatestSpecVersion]),
  }),
  /** Refused (`InvalidState`) while the order is printed: unlock it first. */
  Rpc.make("updatePurchaseOrder", {
    payload: {
      poNo: PositiveInt,
      ...Opened,
      /**
       * For a PO never sent, with nothing received or billed. Refused (`InvalidState`) while it has
       * board or roll lines, whose grades and prices are the supplier's, or any line or charge
       * priced in another currency than the new supplier's. The order address goes back to the
       * supplier's own.
       */
      supplierCode: Schema.optionalKey(AccountCode),
      notes: Schema.optionalKey(Schema.String),
      supplierAddressId: Schema.optionalKey(Schema.NullOr(RowId)),
      /**
       * `customer` on a back-to-back PO that names no address goes wherever its sales order goes.
       * Moving off `customer` forgets an address the PO named.
       */
      deliverTo: Schema.optionalKey(PurchaseDeliverTo),
      /** null on a back-to-back PO: follow its sales order. */
      customerDeliveryAddressId: Schema.optionalKey(Schema.NullOr(RowId)),
      salesOrderNo: Schema.optionalKey(Schema.NullOr(Schema.Int)),
      /** Null clears it. */
      exchangeRate: Schema.optionalKey(Schema.NullOr(Positive.check(atMost("exchangeRate")))),
    },
    success: PurchaseOrder,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * Every charge the PO is to have: those left out come off, those with no `id` are added. Refused
   * (`InvalidState`) while the order is printed or once it is cancelled, and for changing a charge
   * a supplier invoice bills.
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
  /** Refused (`InvalidState`) while the order is printed. */
  Rpc.make("addPurchaseOrderLine", {
    payload: { poNo: PositiveInt, line: NewPurchaseOrderLine },
    success: PurchaseOrderLine,
    error: Schema.Union([...PurchaseRefusals, NotLatestSpecVersion]),
  }),
  /**
   * Refused (`InvalidState`) while the order is printed, except a change to only the job of a
   * sundry that isn't stocked: that is our costing, and the supplier never sees it.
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
      /** Tooling lines only, while nothing is received. */
      tooling: Schema.optionalKey(ToolingLineInput),
      /** Board lines with mill scores only. */
      withMillScores: Schema.optionalKey(Schema.Boolean),
    },
    success: PurchaseOrderLine,
    error: Schema.Union(PurchaseRefusals),
  }),
  Rpc.make("completePurchaseOrderLine", {
    payload: {
      id: RowId,
      /**
       * Whether a line closed more than the supplier's tolerance short raises a follow-up. Default
       * true.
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
   * Cancels every open line. Once goods have come in it needs `received`: `keep` the goods, closing
   * their lines at what came, or `cancel_receipts`, which cancels each receipt (refused as that is,
   * all or nothing; needs `goods.receive`, unless the goods went straight to the customer).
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
   * "" clears it. Ours to look the PO up by: entering it does not unlock the order or make it
   * "changed since sent".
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
   * A PO can be sent more than once (a reprint after a change); each send is kept, with the files
   * that went with it.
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
   * To print in one run (OrderlineBOX `PCKp005`, `PCKp045`): lowest number first, at most 100.
   * Cancelled orders are left out.
   */
  Rpc.make("listPurchaseOrdersToPrint", {
    payload: {
      /** The filters below are then ignored. */
      poNos: Schema.optionalKey(Schema.Array(PositiveInt).check(Schema.isMaxLength(100))),
      type: Schema.optionalKey(PurchaseOrderType),
      supplierCode: Schema.optionalKey(AccountCode),
      orderedFrom: Schema.optionalKey(IsoDate),
      orderedTo: Schema.optionalKey(IsoDate),
      /** Or unlocked since. */
      unprintedOnly: Schema.optionalKey(Schema.Boolean),
      /** On one tab of "Print board orders". */
      boardKind: Schema.optionalKey(BoardOrderKind),
    },
    success: Schema.Array(PurchaseOrder),
  }),
  /**
   * One tab of "Print board orders": those not printed or sent yet, oldest first; with `printed`,
   * the latest `RECENTLY_PRINTED_BOARD_ORDERS`, newest first.
   */
  Rpc.make("listBoardOrdersToPrint", {
    payload: {
      kind: BoardOrderKind,
      printed: Schema.optionalKey(Schema.Boolean),
    },
    success: Schema.Array(BoardOrderToPrint),
  }),
  /**
   * Locks the orders against changes (OrderlineBOX `PCKp005`). Those already printed keep their
   * first print; cancelled orders are skipped.
   */
  Rpc.make("markPurchaseOrdersPrinted", {
    payload: {
      poNos: Schema.Array(PositiveInt).check(Schema.isMinLength(1)).check(Schema.isMaxLength(100)),
    },
    success: Schema.Struct({ marked: Schema.Int }),
    error: NotFound,
  }),
  /**
   * So it can be changed again (OrderlineBOX `PCKs016`). It counts as not printed until it is
   * printed or sent again.
   */
  Rpc.make("unlockPurchaseOrder", {
    payload: { poNo: PositiveInt },
    success: PurchaseOrder,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Old board orders nothing needs any more (OrderlineBOX `PCKs003`): lines still open with nothing
   * received, ordered before the date, and for no live sales order. Oldest first, at most 500.
   */
  Rpc.make("listStaleBoardOrderLines", {
    payload: listStaleBoardOrderLinesFilters,
    success: Schema.Array(PurchaseOrderBookLine),
  }),
  Rpc.make("pageStaleBoardOrderLines", {
    payload: { ...listStaleBoardOrderLinesFilters, ...PageRequest },
    success: ListPage(PurchaseOrderBookLine),
  }),
  /**
   * Each by the rules of `cancelPurchaseOrderLine`, all or nothing; lines already cancelled are
   * left as they are.
   */
  Rpc.make("cancelPurchaseOrderLines", {
    payload: {
      ids: Schema.Array(RowId).check(Schema.isMinLength(1)).check(Schema.isMaxLength(500)),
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
      /** Nothing goes into stock. Refused on a PO that delivers to us, and with pallets. */
      directToCustomer: Schema.optionalKey(Schema.Boolean),
      lines: Schema.Array(GoodsReceiptLineInput).check(Schema.isMinLength(1)),
    },
    success: GoodsReceipt,
    error: Schema.Union([...PurchaseRefusals, OverReceiptRefused]),
  }),
  /**
   * One delivery note that covers lines of several of the supplier's POs (OrderlineBOX `PCKt029`):
   * one GRN per PO, all booked or none. Lines are checked as `receiveGoods` checks them.
   */
  Rpc.make("receiveSupplierDelivery", {
    payload: {
      supplierCode: AccountCode,
      supplierAdviceNo: Schema.optionalKey(Schema.String),
      receivedOn: Schema.optionalKey(IsoDate),
      /** A retried request with the same key returns the GRNs it already made. */
      idempotencyKey: Schema.optionalKey(Schema.NonEmptyString),
      lines: Schema.Array(GoodsReceiptLineInput).check(Schema.isMinLength(1)),
    },
    success: Schema.Array(GoodsReceipt),
    error: Schema.Union([...PurchaseRefusals, OverReceiptRefused]),
  }),
  /**
   * In one transaction. Each sales line gets PO line n; a line with a job takes the job off the
   * plan, as buying a line whole does.
   */
  Rpc.make("enterBackToBackOrder", {
    payload: EnterBackToBackOrderInput,
    success: BackToBackOrder,
    error: Schema.Union([...PurchaseRefusals, BackToBackLineRefused]),
  }),
  /**
   * For a stocked-product PO from this supplier, by part number. Matches part number or
   * description.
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
  Rpc.make("listSupplierPartPrices", {
    payload: {
      supplierCode: Schema.optionalKey(AccountCode),
      partId: Schema.optionalKey(RowId),
      ...Paging,
    },
    success: Schema.Array(SupplierPartPrice),
  }),
  /** One price per supplier and part. */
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
  /** Newest first. */
  Rpc.make("listPurchaseFollowUps", {
    payload: { ...listPurchaseFollowUpsFilters, ...Paging },
    success: Schema.Array(PurchaseFollowUp),
  }),
  Rpc.make("pagePurchaseFollowUps", {
    payload: { ...listPurchaseFollowUpsFilters, ...PageRequest },
    success: ListPage(PurchaseFollowUp),
  }),
  Rpc.make("clearPurchaseFollowUp", {
    payload: { id: RowId, note: Schema.optionalKey(Schema.String) },
    success: PurchaseFollowUp,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Takes sheets set aside as not what was ordered (`GoodsReceiptLineInput.notAsOrdered`): they
   * then count for their job, or as free stock. The follow-up stays open for the credit. Refused
   * when none are set aside.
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
  Rpc.make("pageGoodsReceipts", {
    payload: { ...listGoodsReceiptsFilters, ...PageRequest },
    success: ListPage(GoodsReceiptSummary),
  }),
  Rpc.make("getGoodsReceipt", {
    payload: { grnNo: PositiveInt },
    success: GoodsReceipt,
    error: NotFound,
  }),
  /** For the pallets the receipt put into stock. */
  Rpc.make("goodsReceiptTags", {
    payload: { grnNo: PositiveInt },
    success: GoodsReceiptTags,
    error: NotFound,
  }),
  /**
   * For one booked by mistake: its quantities come off the PO lines (which reopen), its pallets are
   * emptied and its follow-ups cleared; on outwork the job step is reopened. Refused when any of
   * its stock has been issued, moved, allocated or adjusted, or its job completed or closed. Goods
   * delivered straight to the customer need a reason.
   */
  Rpc.make("cancelGoodsReceipt", {
    payload: { grnNo: PositiveInt, reason: Schema.optionalKey(Schema.String) },
    success: GoodsReceipt,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("rollNeeds", {
    payload: RollSource,
    success: RollNeeds,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * Each roll's MSF is converted to pounds at its roll part's basis weight (adding the roll part
   * when there is none), priced per ton, for general stock.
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
    error: Schema.Union(PurchaseRefusals),
  }),
  /**
   * Jobs short of corrugated board, each with a proposed PO line (go-live questionnaire U1, U2). A
   * job whose board is lying free in its own size is listed with 0 sheets to order until they are
   * held for it.
   */
  Rpc.make("listJobBoardProposals", {
    payload: {
      /** The jobs' due dates. */
      dueFrom: Schema.optionalKey(IsoDate),
      dueTo: Schema.optionalKey(IsoDate),
    },
    success: Schema.Array(BoardProposal),
  }),
  /** Which Board to order cannot propose. */
  Rpc.make("listJobsWithoutBoard", {
    payload: {
      dueFrom: Schema.optionalKey(IsoDate),
      dueTo: Schema.optionalKey(IsoDate),
    },
    success: Schema.Array(JobWithoutBoard),
  }),
  /**
   * One PO per supplier, each line for its job (adding the board part when there is none). Free
   * sheets of the job's own size that make up what is not ordered are held for it. Refuses a job
   * (or component) no longer short of board or on two lines, or a supplier that does not sell the
   * grade.
   */
  Rpc.make("raiseJobBoardPurchaseOrders", {
    payload: {
      lines: Schema.Array(ConfirmedBoardLine).check(Schema.isMinLength(1)),
      notes: Schema.optionalKey(Schema.String),
    },
    success: Schema.Array(PurchaseOrder),
    error: Schema.Union(PurchaseRefusals),
  }),
  /**
   * `BoardProposal.freeSheets`, so the job needs fewer bought, or none. Refused when there are none
   * for it.
   */
  Rpc.make("holdFreeBoardForJob", {
    payload: {
      woNo: PositiveInt,
      /** Defaults to 1. */
      component: Schema.optionalKey(BoardComponent),
    },
    success: Schema.Struct({ sheets: Schema.Number }),
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** Each with a proposed PO line. */
  Rpc.make("listKitPartProposals", {
    payload: {},
    success: Schema.Array(KitPartProposal),
  }),
  /**
   * One PO per supplier, with bought-in specs (stocked-product POs) apart from other parts (sundry
   * POs). Each line is for its kit job, so goods-in holds what arrives for the kit. Refuses a part
   * the kit is no longer short of.
   */
  Rpc.make("raiseKitPartPurchaseOrders", {
    payload: {
      lines: Schema.Array(ConfirmedKitPartLine).check(Schema.isMinLength(1)),
      notes: Schema.optionalKey(Schema.String),
    },
    success: Schema.Array(PurchaseOrder),
    error: Schema.Union(PurchaseRefusals),
  }),
).middleware(Authentication) {}
