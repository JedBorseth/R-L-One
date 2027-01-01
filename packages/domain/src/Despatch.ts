import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  AccountCode,
  atMost,
  FlagIds,
  FollowFilters,
  InsufficientStock,
  InvalidState,
  IsoDate,
  LIMITS,
  ListPage,
  ListSort,
  NonNegative,
  NotFound,
  Opened,
  PageRequest,
  Paging,
  Positive,
  PositiveInt,
  PrintedAddress,
  RowId,
  ValidationFailed,
  within,
} from "./Common.ts";
import { CreditStatus, CustomerCode, CustomerNotFound, DeliveryAddress } from "./Customer.ts";
import { DespatchCustoms } from "./Customs.ts";
import {
  CarrierDefaults,
  CarrierDetails,
  CarrierDetailsInput,
  DeliveryMethod,
  DeliveryProblem,
  DeliveryTerms,
  DeliveryTermsInput,
  DeliveryWindow,
  DriverNoteInput,
  DropShipSupply,
  FreightReasonInput,
  LastCarrier,
  NotOnTimeWhy,
  OrderInstructions,
  PastDelivery,
  RECEIPT_NOTE_MAX,
  ShippingAnswers,
  ShippingRules,
  StopDelivery,
} from "./Delivery.ts";
import { BoardMarks, DeliveryAppointment } from "./DeliveryPlan.ts";
import { FreightLine, FreightLineInput } from "./Freight.ts";
import { InvoiceStatus } from "./Invoice.ts";
import { ItemNo } from "./ItemNumber.ts";
import { despatchStatuses } from "./literals.ts";
import { OrderDateReason } from "./OrderDates.ts";
import { EmailOutcome } from "./Quote.ts";
import { NeedsConfirming } from "./Surprising.ts";

/**
 * Despatch: ship finished stock against open order lines of one customer. A despatch note
 * (the BOL) takes the stock off pallets, closes fully shipped lines and raises its invoice in
 * one transaction. The two are numbered apart: BOLs 600001+, invoices 500000+.
 */

/** BOL number. One brought over from OrderlineBOX shares its number with its invoice. */
export const DespatchNo = RowId;

export const DespatchStatus = Schema.Literals(despatchStatuses);
export type DespatchStatus = typeof DespatchStatus.Type;

/**
 * Where a BOL's signed proof of delivery stands: uploaded (or drawn by our driver's phone), on
 * paper in the office's file, still missing, or not needed, as the BOL is cancelled or the load
 * was refused or came back.
 */
export const ProofStatus = Schema.Literals(["uploaded", "on_file", "missing", "not_needed"]);
export type ProofStatus = typeof ProofStatus.Type;

/** The most BOLs marked "signed copy on file" at once. */
export const MAX_PROOFS_ON_FILE = 500;

/** The most a weight (lb) or volume (ft³) can be: far over any truck, so a slip of the keys. */
export const MAX_SHIPMENT_MEASURE = 9_999_999;
const ShipmentMeasure = NonNegative.pipe(
  Schema.check(Schema.isLessThanOrEqualTo(MAX_SHIPMENT_MEASURE)),
);

/** An open order line with the stock that could ship against it (delivery requirements). */
export const DespatchableLine = Schema.Struct({
  salesOrderLineId: RowId,
  orderNo: RowId,
  lineNo: RowId,
  customerCode: Schema.String,
  customerName: Schema.String,
  /**
   * The customer's credit status, so the shipper sees an account on stop (despatch refuses it)
   * or over its limit before choosing its lines (docs/quote-to-invoice-gaps.md 6.7). Null for
   * staff without `contacts.view`, who also get `deliveryAddressCity` as "".
   */
  creditStatus: Schema.NullOr(CreditStatus),
  /** Its order is to be paid for first and is not (`OrderPrepayment.due`): a BOL is refused. */
  prepaymentDue: Schema.Boolean,
  /** Waiting still, with some of it paid. */
  partPaid: Schema.Boolean,
  /**
   * Who gave the credit override that lets the customer's next shipment through although they are
   * on stop; null when there is none, or nothing to let through.
   */
  stopOverriddenBy: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** The line's customer PO, or the order's when the line has none. */
  customerPo: Schema.String,
  /** Where the order delivers; null for the account's own address. */
  deliveryAddressId: Schema.NullOr(RowId),
  /** The delivery address's name ("" when it has none); null for the account's own address. */
  deliveryAddressName: Schema.NullOr(Schema.String),
  deliveryAddressNumber: Schema.NullOr(Schema.Int),
  deliveryAddressCity: Schema.NullOr(Schema.String),
  partId: RowId,
  partNo: Schema.String,
  /** The item's flags (Setup > Item flags): shown on the screens, never on the printed BOL. */
  flagIds: Schema.optionalKey(FlagIds),
  description: Schema.String,
  dueOn: IsoDate,
  quantity: Schema.Number,
  despatchedQty: Schema.Number,
  /** Of the line, what an invoice billed ahead and has not shipped: closed short, it is credited. */
  billedAheadQty: Schema.Number,
  outstanding: Schema.Number,
  worksOrderNo: Schema.NullOr(RowId),
  /** On open pallets of the line's job. */
  allocatedStock: Schema.Number,
  /** On open pallets of the part not allocated to any job: other lines may be waiting for it too. */
  freeStock: Schema.Number,
  /**
   * What of `outstanding` is ready: its job's pallets, then the free stock the item's deliveries
   * due before it leave. Added up over any lines it is never more than is there. All of it when
   * the supplier ships it direct.
   */
  readyQty: Schema.Number,
  /**
   * The call-off instalment this row is for. A line with a call-off schedule shows one row
   * per instalment still to deliver, with that instalment's date as `dueOn` and its
   * balance (capped at the line's) as `outstanding`, then one row (`unscheduled`) for any
   * quantity no instalment calls off; a line without a schedule shows one row.
   */
  callOffId: Schema.NullOr(RowId),
  callOffSeq: Schema.NullOr(Schema.Int),
  callOffReference: Schema.NullOr(Schema.String),
  /** The part of a line with a call-off schedule that no instalment calls off. */
  unscheduled: Schema.Boolean,
  /**
   * The most that may ship against the order line now (whatever the call-off): what is left of
   * its quantity plus the over/under allowance (`overUnderPct`, from the quoting settings).
   */
  maxQuantity: Schema.Number,
  /** How far over the order quantity a line may ship, in percent: 0 for an exact-quantity line. */
  overUnderPct: Schema.Number,
  /** The delivery address's city, else the account's ("" for staff without `contacts.view`). */
  city: Schema.String,
  /** The delivery address's post code, else the account's ("" for staff without `contacts.view`). */
  postcode: Schema.String,
  /** The customer's own reference for the item. */
  customerRef: Schema.String,
  /** Pallets the outstanding quantity needs at the item's quantity per pallet; null when it has none. */
  palletsRequired: Schema.NullOr(Schema.Int),
  /**
   * What the outstanding quantity is worth at the line's price (a lot price counts whole until
   * the line first ships). Null for staff without `prices.view`.
   */
  outstandingValue: Schema.NullOr(Schema.Number),
  /** The order's currency, which the value is in, and its rate (Canadian dollars per one unit). */
  currencyCode: Schema.String,
  exchangeRate: Schema.NullOr(Schema.Number),
  /** How many notes the line's order has (`addOrderNote`). */
  orderNoteCount: Schema.Int,
  /** The order's special instructions; "" when it has none. */
  specialInstructions: Schema.String,
  /** The customer takes exactly the quantity ordered (the order line's Exact Qty?). */
  exactQty: Schema.Boolean,
  /** The item's pallet type (a `pallet_type` code); null when its spec gives none. */
  palletTypeCode: Schema.NullOr(Schema.String),
  /** What one weighs in lb, from its blank and board; null when its board has no weight. */
  unitWeightLb: Schema.NullOr(Schema.Number),
  /**
   * Why it has none, to tell the shipper: its board grade has no weight (Setup > Board grades),
   * it is laminated, or its item says no board or blank size. Null when it has one.
   */
  noWeight: Schema.optionalKey(
    Schema.NullOr(Schema.Literals(["board_weight", "laminated", "no_board", "no_size"])),
  ),
  /** The item's board as Setup > Board grades names it; null when it says none. */
  board: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** The item's quantity per pallet; null when it has none. */
  piecesPerPallet: Schema.NullOr(Schema.Int),
  /**
   * The open draft despatch note this row is on (the same order line and call-off), if any:
   * its note is printed for picking but not yet confirmed.
   */
  draftNo: Schema.NullOr(RowId),
  /**
   * The back-to-back PO whose supplier delivers this line straight to the customer, so it can
   * be despatched with no stock (`dropShip`); null when there is none.
   */
  dropShipPoNo: Schema.NullOr(RowId),
  /** Whether its supplier was sent that PO, and what it delivered; null without one. */
  dropShipSupply: Schema.optionalKey(Schema.NullOr(DropShipSupply)),
  /** The job still open that will make the rest of the line (or one split off it); null with none. */
  restJobNo: Schema.optionalKey(Schema.NullOr(RowId)),
  /** The back-to-back PO still to bring more of it; null with none. */
  restPoNo: Schema.optionalKey(Schema.NullOr(RowId)),
  /** The planned trip the order line is on, if any (`planOrderLines`). */
  tripNo: Schema.NullOr(RowId),
  /** The carrier the order's last BOL to this address went by; null when none did. */
  lastCarrier: Schema.NullOr(LastCarrier),
  /** The customer, or where the line goes, must be told before it ships (`shippingRulesFor`). */
  notifyBeforeShipping: Schema.Boolean,
  /** They need the invoice before it ships. */
  invoiceBeforeShipping: Schema.Boolean,
  /** What the delivery board says of it: its BOL starts from this (`deliveryPlanOf`). */
  marks: BoardMarks,
});
export type DespatchableLine = typeof DespatchableLine.Type;

/**
 * How many pallets go when `takes` come off a line's stock pallets and one holds more than the item
 * goes on a pallet: goods booked in as one lump, which the stock records don't split. Each pallet
 * taken from counts once, and a lump as many as the item's per pallet makes of what comes off it.
 * Undefined when the stock pallets say it themselves: a BOL with no count of its own counts those.
 */
export const plannedPallets = (
  piecesPerPallet: number | null | undefined,
  takes: ReadonlyArray<{ readonly quantity: number }>,
): number | undefined =>
  piecesPerPallet != null &&
  piecesPerPallet > 0 &&
  takes.some((take) => take.quantity > piecesPerPallet)
    ? takes.reduce((n, take) => n + Math.ceil(take.quantity / piecesPerPallet), 0)
    : undefined;

export const ListDespatchableLinesPayload = Schema.Struct({
  customerCode: Schema.optionalKey(AccountCode),
  /** Only this order's lines. */
  orderNo: Schema.optionalKey(RowId),
  /** Lines due on or after this date. */
  dueFrom: Schema.optionalKey(IsoDate),
  /** Lines due on or before this date. */
  dueTo: Schema.optionalKey(IsoDate),
  /** Lines whose order delivers to this address; null for the account's own address. */
  deliveryAddressId: Schema.optionalKey(Schema.NullOr(RowId)),
  /**
   * Also list lines with no stock to ship. Default false. Lines a supplier delivers direct
   * (`dropShipPoNo`) are listed either way.
   */
  includeWithoutStock: Schema.optionalKey(Schema.Boolean),
  /** Only the order lines planned on this trip. */
  tripNo: Schema.optionalKey(RowId),
  /**
   * The delivery requirements' report type: true lists only rows on an open draft despatch
   * note (despatch not confirmed), false only rows on none (despatch note not printed).
   */
  onDraft: Schema.optionalKey(Schema.Boolean),
  ...FollowFilters,
  ...Paging,
});
export type ListDespatchableLinesPayload = typeof ListDespatchableLinesPayload.Type;

/** `listDespatchableLines` a page at a time, with no cap (`pageDespatchableLines`). */
export const PageDespatchableLinesPayload = Schema.Struct({
  ...ListDespatchableLinesPayload.fields,
  ...PageRequest,
});

export const DespatchPalletInput = Schema.Struct({
  palletId: RowId,
  quantity: Positive.check(atMost("quantity")),
});

/** Pallets of one size in a consignment: `pallets` pallets of `quantity` each. */
export const PalletGroup = Schema.Struct({
  pallets: PositiveInt,
  quantity: Positive,
});
export type PalletGroup = typeof PalletGroup.Type;

/** Pallets as they are typed: no more than there can be (`LIMITS`). */
const TypedPalletGroup = Schema.Struct({
  pallets: PositiveInt.check(atMost("pallets")),
  quantity: Positive.check(atMost("quantity")),
});

export const DespatchLineInput = Schema.Struct({
  salesOrderLineId: RowId,
  quantity: Positive.check(atMost("quantity")),
  /** Close the order line even if less than outstanding ships. */
  completeLine: Schema.optionalKey(Schema.Boolean),
  /**
   * The call-off instalment this delivers. Omit for a line with a schedule to deliver its
   * earliest instalment still outstanding; null delivers quantity no instalment calls off.
   */
  callOffId: Schema.optionalKey(Schema.NullOr(RowId)),
  /**
   * The pallets loaded; their quantities must add up to `quantity`, and the stock leaves them
   * where they stand. Omit to take those on the line's printed pick list, then its job pallets,
   * then free pallets of the part, oldest first. The shipping screens always say which.
   */
  pallets: Schema.optionalKey(Schema.Array(DespatchPalletInput).check(Schema.isMinLength(1))),
  /** How many pallets the line went on (`nopallets`). Defaults to `palletGroups`' pallets. */
  palletCount: Schema.optionalKey(
    Schema.Int.check(within("pallets")).check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  /** The line's pallets by size: they must hold its quantity, and make its `palletCount`. */
  palletGroups: Schema.optionalKey(Schema.Array(TypedPalletGroup)),
  /**
   * The supplier ships it straight to the customer (a back-to-back despatch): no stock is
   * taken. Only for a line bought on a back-to-back PO that delivers to the customer.
   */
  dropShip: Schema.optionalKey(Schema.Boolean),
  /**
   * The customer's PO, for an order line that has none (`custorder`): saved on the line, so the
   * BOL and its invoice carry it. Refused when the line has another: that is changed on the order.
   */
  customerPo: Schema.optionalKey(Schema.String),
});
export type DespatchLineInput = typeof DespatchLineInput.Type;

export const CreateDespatchPayload = Schema.Struct({
  customerCode: AccountCode,
  /**
   * Where the goods go. Defaults to the lines' delivery address: every line must deliver to
   * the same address (or all to the account's own), and when they deliver to one
   * this must be it.
   */
  deliveryAddressId: Schema.optionalKey(RowId),
  /**
   * Move the lines' orders to `deliveryAddressId` (all their lines, but those with a ship-to of
   * their own), so the order follows where the goods go. Without it the lines must already deliver there.
   */
  moveOrdersToAddress: Schema.optionalKey(Schema.Boolean),
  /**
   * A BOL number keyed by hand, for a note written out on paper. It must be unused and below
   * the next number the BOL series gives. Omit to number it automatically.
   */
  despatchNo: Schema.optionalKey(PositiveInt),
  /** Defaults to today. Also the invoice date. */
  despatchDate: Schema.optionalKey(IsoDate),
  narrative: Schema.optionalKey(Schema.String),
  haulier: Schema.optionalKey(Schema.String),
  /**
   * The delivery method, window, freight terms and call-ahead. Each defaults to the
   * customer's.
   */
  ...DeliveryTermsInput,
  ...CarrierDetailsInput,
  /**
   * Print the despatch note blind: without RL Packaging's name, logo or address, for goods
   * shipped on the customer's behalf. Defaults to blind when a delivery on it is tagged blind on
   * the delivery board or the address always ships blind (`startsBlind`);
   * `setDespatchBlind` changes it later.
   * Needs a delivery address with a name: a blind note never names the customer.
   */
  blind: Schema.optionalKey(Schema.Boolean),
  /** The consignment's gross and net weight (lb) and volume (ft³), printed on the invoice. */
  grossWeight: Schema.optionalKey(ShipmentMeasure),
  netWeight: Schema.optionalKey(ShipmentMeasure),
  volume: Schema.optionalKey(ShipmentMeasure),
  /** How many pallets the consignment went on. Defaults to the groups' or the lines' pallets. */
  palletCount: Schema.optionalKey(
    Schema.Int.check(within("pallets")).check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  /**
   * The pallets by size. Their pallets times quantity must add up to the quantity despatched,
   * and their pallets to `palletCount` when both are given.
   */
  palletGroups: Schema.optionalKey(Schema.Array(TypedPalletGroup)),
  /** A retried request with the same key returns the despatch already made. */
  idempotencyKey: Schema.optionalKey(Schema.NonEmptyString),
  /**
   * The freight line its invoice bills. Omit to add the freight the freight settings give
   * (none while the method is "No automatic freight"); null adds none.
   */
  freight: Schema.optionalKey(Schema.NullOr(FreightLineInput)),
  /**
   * Why freight is billed on a Collect or Third party load (`othersPayFreight`): needed with
   * `freight`, and the settings add none there.
   */
  freightReason: FreightReasonInput,
  /**
   * The trip whose drops this despatches (OrderlineBOX's `trip`): the BOL goes on it as its
   * last stop. The trip must still be planned and the despatch go on our own truck.
   */
  tripNo: Schema.optionalKey(RowId),
  ...ShippingAnswers,
  /** For the driver alone, never printed on the BOL. Defaults to the ship-to's or customer's. */
  driverNote: Schema.optionalKey(DriverNoteInput),
  lines: Schema.Array(DespatchLineInput).check(Schema.isMinLength(1)),
});
export type CreateDespatchPayload = typeof CreateDespatchPayload.Type;

export const DespatchPallet = Schema.Struct({
  palletId: RowId,
  /** Taken off the pallet for this line. */
  quantity: Schema.Number,
  /**
   * What is on the pallet now: a pallet partly shipped keeps the rest in stock and needs a new
   * load tag with that count.
   */
  leftOnPallet: Schema.optionalKey(Schema.Number),
  /**
   * The job that booked the pallet in, whose labels print its load tag; null for stock added by
   * hand, received or returned. Not always the order line's own job.
   */
  madeByWoNo: Schema.optionalKey(Schema.NullOr(RowId)),
});

export const DespatchLine = Schema.Struct({
  id: RowId,
  /**
   * How many of `quantity` credit notes took back themselves, into stock or to scrap: no longer there
   * to return. Not what its returns took back.
   */
  backOnCredits: Schema.optionalKey(Schema.Number),
  salesOrderLineId: RowId,
  orderNo: RowId,
  lineNo: RowId,
  /** The order line's job (works order) number; null for bought-in or stock lines. */
  woNo: Schema.NullOr(RowId),
  customerPo: Schema.String,
  partId: RowId,
  partNo: Schema.String,
  /** The item's flags (Setup > Item flags): shown on the screens, never on the printed BOL. */
  flagIds: Schema.optionalKey(FlagIds),
  /** The item (spec) and version the part is made to; null for a part with no spec. */
  specNo: Schema.NullOr(ItemNo),
  versionNo: Schema.NullOr(Schema.Int),
  /** The customer's own part number for the line. */
  customerRef: Schema.String,
  description: Schema.String,
  /** When this shipment was due (docs/sales.md, "Call-offs"). */
  dueOn: IsoDate,
  /** The order line's quantity. */
  orderedQty: Schema.Number,
  quantity: Schema.Number,
  /** Shipped of the order line on BOLs made before this one, cancelled ones left out. */
  shippedBefore: Schema.Number,
  /** Still to ship of the order line once this BOL went; 0 when it closed the line. */
  toFollow: Schema.Number,
  /** The order line's Delivery reference (a dock booking, the customer's release number). */
  deliveryRef: Schema.String,
  /** This despatch closed the order line. */
  completeLine: Schema.Boolean,
  /** The call-off instalment delivered, if the line has a schedule. */
  callOff: Schema.NullOr(
    Schema.Struct({ id: RowId, seq: Schema.Int, dueOn: IsoDate, reference: Schema.String }),
  ),
  /** The order line's Disposable Pallets?: the goods go on one-way pallets. */
  disposablePallets: Schema.Boolean,
  pallets: Schema.Array(DespatchPallet),
  /** How many pallets the line went on; null when not recorded. */
  palletCount: Schema.NullOr(Schema.Int),
  /**
   * How the quantity sits on them ("3 × 3,200, 1 × 3,204"): as typed, else from the stock pallets
   * it was taken from when their number is the line's. Empty when not known.
   */
  palletGroups: Schema.Array(PalletGroup),
  /** The supplier shipped it straight to the customer: no stock was taken. */
  dropShip: Schema.Boolean,
  /**
   * The PO the supplier delivers a drop-ship on, while its line is still open: receiving it as
   * delivered to the customer closes the line. Null once it is, and for goods from stock.
   */
  openSupplierPoNo: Schema.NullOr(RowId),
  /** How much of a drop-ship its PO's receipts say the supplier delivered; null for our own goods. */
  supplierArrived: Schema.optionalKey(Schema.NullOr(Schema.Number)),
});
export type DespatchLine = typeof DespatchLine.Type;

export const DespatchSummary = Schema.Struct({
  despatchNo: DespatchNo,
  status: DespatchStatus,
  customerCode: Schema.String,
  customerName: Schema.String,
  deliveryAddressId: Schema.NullOr(RowId),
  /** The customer's purchase orders its lines are for. */
  customerPos: Schema.Array(Schema.String),
  despatchDate: IsoDate,
  narrative: Schema.String,
  /** The carrier's name when a carrier takes it. */
  haulier: Schema.String,
  /** How it goes, copied from the customer when it was made (docs/transport.md). */
  ...DeliveryTerms.fields,
  /** The supplier delivers all of it straight to the customer: no truck of ours takes it. */
  supplierDelivers: Schema.optionalKey(Schema.Boolean),
  /** Weights in lb and volume in ft³; null when not recorded. */
  grossWeight: Schema.NullOr(Schema.Number),
  netWeight: Schema.NullOr(Schema.Number),
  volume: Schema.NullOr(Schema.Number),
  /** How many pallets it went on; null when not recorded. */
  palletCount: Schema.NullOr(Schema.Int),
  palletGroups: Schema.Array(PalletGroup),
  totalQuantity: Schema.Number,
  lineCount: Schema.Int,
  /** The invoice raised with the despatch, if any. */
  invoiceNo: Schema.NullOr(RowId),
  invoiceStatus: Schema.NullOr(InvoiceStatus),
  /** In the invoice's currency. Null too for staff without `prices.view`. */
  invoiceTotal: Schema.NullOr(Schema.Number),
  /** Canadian dollars to one of the invoice's currency; null on a Canadian dollar invoice. */
  invoiceExchangeRate: Schema.NullOr(Schema.Number),
  /** The invoice's currency; without an invoice, the customer's. */
  invoiceCurrencyCode: Schema.String,
  createdAt: Schema.Date,
  /** The despatch note prints without RL Packaging's details. */
  blind: Schema.Boolean,
  /** It ships outside Canada, so it needs customs paperwork (`isCrossBorder`). */
  crossBorder: Schema.Boolean,
  /** When the signed proof of delivery was uploaded; null while there is none. */
  proofUploadedAt: Schema.NullOr(Schema.Date),
  proofStatus: ProofStatus,
  /** The delivery trip it is a stop on, and that trip's date; null when on none. */
  tripNo: Schema.NullOr(Schema.Int),
  tripDate: Schema.NullOr(IsoDate),
  /** Short, damaged, refused or not delivered; null when nothing went wrong. */
  deliveryProblem: Schema.NullOr(DeliveryProblem),
  /** A customer pickup packed and waiting for the customer: when that was said; null until then. */
  readyForPickupAt: Schema.NullOr(Schema.Date),
});
export type DespatchSummary = typeof DespatchSummary.Type;

/** File types a proof of delivery may be: a PDF scan or a photo. */
export const ProofContentType = Schema.Literals([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
]);
export type ProofContentType = typeof ProofContentType.Type;

/** The largest proof of delivery file, in bytes (5 MB). */
export const PROOF_MAX_BYTES = 5 * 1024 * 1024;

/** The signed proof of delivery stored against a despatch note, without its content. */
export const ProofOfDelivery = Schema.Struct({
  fileName: Schema.String,
  contentType: ProofContentType,
  sizeBytes: Schema.Int,
  /** The name of the member of staff who uploaded it. */
  uploadedBy: Schema.NullOr(Schema.String),
  uploadedAt: Schema.Date,
  /**
   * The customer may open it from their order-status page. Null for our driver's receipt: the
   * customer gets a copy of their own, without the photo.
   */
  customerMaySee: Schema.NullOr(Schema.Boolean),
});
export type ProofOfDelivery = typeof ProofOfDelivery.Type;

/** The proof of delivery with its content, to view or download. */
export const ProofOfDeliveryFile = Schema.Struct({
  ...ProofOfDelivery.fields,
  data: Schema.Uint8ArrayFromBase64,
});
export type ProofOfDeliveryFile = typeof ProofOfDeliveryFile.Type;

export const UploadProofOfDeliveryPayload = Schema.Struct({
  despatchNo: RowId,
  fileName: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  contentType: ProofContentType,
  /** The file's bytes (base64 on the wire), at most `PROOF_MAX_BYTES`. */
  data: Schema.Uint8ArrayFromBase64,
  /** Let the customer open it from their order-status page. Default false. */
  customerMaySee: Schema.optionalKey(Schema.Boolean),
});
export type UploadProofOfDeliveryPayload = typeof UploadProofOfDeliveryPayload.Type;

/**
 * Whether `quantity` may go out, come back or be billed: boxes are whole. A part of one is only
 * let through where the quantity still left has one, which some old records do.
 */
export const isWholeEnough = (quantity: number, left: number) =>
  Number.isInteger(quantity) || !Number.isInteger(left);
/** Why it may not, for order line `ref` ("300245/1"). */
export const partBoxText = (ref: string, quantity: number) =>
  `Order ${ref}: ${quantity} is not a whole number. Boxes ship whole.`;

/**
 * A despatch line asks for more than the order line may still take: its outstanding quantity
 * plus the over/under allowance on the order quantity.
 */
export class OverShipment extends Schema.TaggedError<OverShipment>()("OverShipment", {
  orderNo: Schema.Number,
  lineNo: Schema.Number,
  requested: Schema.Number,
  /** The most this despatch may ship against the line. */
  allowed: Schema.Number,
  orderedQty: Schema.Number,
  overUnderPct: Schema.Number,
}) {}

/** Where the goods went, for the bill of lading. */
export const DespatchAddress = Schema.Struct({
  id: RowId,
  number: Schema.Int,
  name: Schema.String,
  addressLines: Schema.Array(Schema.String),
  city: Schema.String,
  region: Schema.String,
  postcode: Schema.String,
  country: Schema.String,
  phone: Schema.String,
  /** Who to ask for there ("" for nobody, and for staff without `contacts.view`). */
  contactName: Schema.String,
});

/**
 * An email of a despatch's proof of delivery from orders@rlpackaging.ca, or an attempt that did
 * not go out (docs/email.md, "Proof of delivery"). `automatic` when RL One sent it by itself
 * once our driver confirmed an all-good delivery; otherwise someone pressed the BOL's "Email
 * proof of delivery".
 */
export const ProofEmail = Schema.Struct({
  id: PositiveInt,
  automatic: Schema.Boolean,
  /** Who it was addressed to (empty without `contacts.view`, and when there was nobody). */
  recipients: Schema.Array(Schema.String),
  /** Addressed but not sent to: staging emails only @rlpackaging.ca addresses. */
  withheld: Schema.Array(Schema.String),
  subject: Schema.String,
  outcome: EmailOutcome,
  /** Why it was logged only or failed ("…: no email address"); empty when it went to everyone. */
  detail: Schema.String,
  sentAt: Schema.Date,
  sentByName: Schema.NullOr(Schema.String),
});
export type ProofEmail = typeof ProofEmail.Type;

/** Why nothing was emailed when the delivery address and the order have no email address. */
export const PROOF_EMAIL_NO_ADDRESS = "Proof of delivery not emailed: no email address";

/**
 * Emailing a despatch's proof of delivery to the customer (docs/transport.md, "Emailing the
 * proof of delivery"): only a delivery our driver confirmed in driver mode, with the customer's
 * copy the phone drew (the signature, never the photo), to a customer switched on.
 */
export const ProofEmailing = Schema.Struct({
  /** The customer's "Email proof of delivery" switch. */
  customerOn: Schema.Boolean,
  /**
   * Our driver confirmed the delivery in driver mode and the phone sent the customer's copy.
   * False for a carrier's signed BOL uploaded as a scan, and before the delivery.
   */
  hasCustomerCopy: Schema.Boolean,
  /**
   * Where it goes: the delivery address's contact email, else who ordered, else the contact
   * on its item. Null when neither has one; "" without `contacts.view`.
   */
  recipient: Schema.NullOr(Schema.String),
  /** Each email of it, and each attempt, oldest first. */
  emails: Schema.Array(ProofEmail),
});
export type ProofEmailing = typeof ProofEmailing.Type;

/**
 * Staff without `contacts.view` get both addresses with only their names, and the delivery
 * instructions without phone numbers or emails.
 */
export const DespatchDetail = Schema.Struct({
  ...DespatchSummary.fields,
  deliveryAddress: Schema.NullOr(DespatchAddress),
  /** The customer's account (invoice) address; the goods go here when `deliveryAddress` is null. */
  invoiceAddress: PrintedAddress,
  ...CarrierDetails.fields,
  /** The customer's standing delivery instructions, printed on the despatch note. */
  deliveryInstructions: Schema.String,
  /** The special instructions of the orders it ships, printed on it too. */
  orderInstructions: Schema.Array(OrderInstructions),
  lines: Schema.Array(DespatchLine),
  proofOfDelivery: Schema.NullOr(ProofOfDelivery),
  /** The driver's record of the delivery, from driver mode; null until then. */
  delivery: Schema.NullOr(StopDelivery),
  /** Attempts not delivered, and records changed since, oldest first (`cameBack`). */
  pastDeliveries: Schema.Array(PastDelivery),
  /**
   * The pallets its invoice bills, at the orders' pallet prices; null when no order on it
   * charges for pallets, or there is no invoice. "Correct BOL" uses it to say what a new count
   * does to the invoice.
   */
  palletsBilled: Schema.NullOr(Schema.Number),
  /** The freight line its invoice bills; null when there is none (docs/transport.md). */
  freight: Schema.NullOr(FreightLine),
  /** Why it bills freight though the customer or a third party pays the carrier; else "". */
  freightReason: Schema.optionalKey(Schema.String),
  /** Its address was changed since it went: this BOL, and its papers, keep the old one. */
  addressChangedSince: Schema.optionalKey(Schema.Boolean),
  /** What its commercial invoice for customs says; null when it ships within Canada. */
  customs: Schema.NullOr(DespatchCustoms),
  /** Emailing the proof of delivery to the customer, and the emails sent. */
  proofEmailing: ProofEmailing,
  /** For the driver alone: on the trip sheet and in driver mode, never on the BOL or invoice. */
  driverNote: Schema.String,
  /** Its appointment and tags on the delivery board when it was made (`deliveryPlanOf`). */
  appointment: Schema.NullOr(DeliveryAppointment),
  boardTags: Schema.Array(Schema.String),
  /** Whoever shipped it said the customer had been told, and had been sent the invoice. */
  customerNotified: Schema.Boolean,
  invoiceSentFirst: Schema.Boolean,
  /** Who said it is ready for the customer to pick up. */
  readyForPickupBy: Schema.NullOr(Schema.String),
  /** Who said its signed copy is kept on paper, and when; null when nobody has. */
  proofOnFile: Schema.NullOr(Schema.Struct({ at: Schema.Date, by: Schema.NullOr(Schema.String) })),
});
export type DespatchDetail = typeof DespatchDetail.Type;

const palletCountInput = Schema.NullOr(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: LIMITS.pallets })),
);

/**
 * What was typed wrong on a BOL, put right without cancelling it (docs/transport.md,
 * "Correcting a BOL"). A field left out stays; null clears one. What shipped, and to whom,
 * is not among them: that still takes a cancel, or a return.
 */
export const CorrectDespatchPayload = Schema.Struct({
  despatchNo: DespatchNo,
  ...Opened,
  /** Its invoice's date too, so refused once the invoice is issued. */
  despatchDate: Schema.optionalKey(IsoDate),
  grossWeight: Schema.optionalKey(Schema.NullOr(ShipmentMeasure)),
  netWeight: Schema.optionalKey(Schema.NullOr(ShipmentMeasure)),
  volume: Schema.optionalKey(Schema.NullOr(ShipmentMeasure)),
  palletCount: Schema.optionalKey(palletCountInput),
  /** Pallets of the BOL's own lines; a line left out stays. */
  linePallets: Schema.optionalKey(
    Schema.Array(Schema.Struct({ despatchLineId: RowId, palletCount: palletCountInput })),
  ),
  /** The notes printed on the BOL; a pending invoice with the same notes follows. */
  narrative: Schema.optionalKey(Schema.String),
  /** The note for the driver; not printed, so it changes nothing the customer has. */
  driverNote: Schema.optionalKey(DriverNoteInput),
  /**
   * Bill the new pallets on its pending invoice, and work its freight out again when the freight
   * settings gave it. Ignored once the invoice is issued. Default false.
   */
  updateInvoice: Schema.optionalKey(Schema.Boolean),
});
export type CorrectDespatchPayload = typeof CorrectDespatchPayload.Type;

/** What emailing a proof of delivery did: the despatch as it now stands, and the email's record. */
export const ProofEmailed = Schema.Struct({
  despatch: DespatchDetail,
  email: ProofEmail,
});
export type ProofEmailed = typeof ProofEmailed.Type;

export const ListDespatchesPayload = Schema.Struct({
  customerCode: Schema.optionalKey(AccountCode),
  status: Schema.optionalKey(DespatchStatus),
  /** Despatches with a line of this sales order. */
  orderNo: Schema.optionalKey(RowId),
  /** Despatch dates from/to, inclusive. */
  from: Schema.optionalKey(IsoDate),
  to: Schema.optionalKey(IsoDate),
  /** Only despatches whose signed proof of delivery is still missing (`ProofStatus`). */
  missingProof: Schema.optionalKey(Schema.Boolean),
  deliveryMethod: Schema.optionalKey(DeliveryMethod),
  ...Paging,
});
export type ListDespatchesPayload = typeof ListDespatchesPayload.Type;

/** The columns the despatch history can be sorted by on the server. */
export const despatchSorts = ["despatchNo", "despatchDate", "customer"] as const;

/**
 * One page of despatch notes (`pageDespatches`), searched, filtered and sorted on the server.
 * Newest first unless `sort` says otherwise.
 */
export const PageDespatchesPayload = Schema.Struct({
  customerCode: Schema.optionalKey(AccountCode),
  /** Despatch, invoice, customer PO or PRO number, customer code or name contains it. */
  search: Schema.optionalKey(Schema.String),
  statuses: Schema.optionalKey(Schema.Array(DespatchStatus)),
  /** Despatches with a line of this sales order. */
  orderNo: Schema.optionalKey(RowId),
  /** Despatch dates from/to, inclusive. */
  from: Schema.optionalKey(IsoDate),
  to: Schema.optionalKey(IsoDate),
  /** Only despatches whose signed proof of delivery is still missing (`ProofStatus`). */
  missingProof: Schema.optionalKey(Schema.Boolean),
  /** Only BOLs whose delivery problem nobody has dealt with yet. */
  openProblem: Schema.optionalKey(Schema.Boolean),
  /** Only customer pickups marked ready and not collected yet (delivered or signed for). */
  readyForPickup: Schema.optionalKey(Schema.Boolean),
  sort: Schema.optionalKey(ListSort(despatchSorts)),
  ...PageRequest,
});
export type PageDespatchesPayload = typeof PageDespatchesPayload.Type;

/**
 * Change how a confirmed despatch goes: its delivery terms, carrier and carrier's details.
 * Fields left out stay as they are.
 */
export const SetDespatchDeliveryPayload = Schema.Struct({
  despatchNo: RowId,
  ...Opened,
  ...DeliveryTermsInput,
  ...CarrierDetailsInput,
  haulier: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
  /** Needed to keep billing its freight once the terms say somebody else pays the carrier. */
  freightReason: FreightReasonInput,
});
export type SetDespatchDeliveryPayload = typeof SetDespatchDeliveryPayload.Type;

/**
 * Change or remove a despatch's freight line while its invoice is pending. Omit `freight` to
 * work it out again from the freight settings; null removes it.
 */
export const SetDespatchFreightPayload = Schema.Struct({
  despatchNo: RowId,
  ...Opened,
  freight: Schema.optionalKey(Schema.NullOr(FreightLineInput)),
  /** As on `createDespatch`: why a Collect or Third party load bills it. */
  freightReason: FreightReasonInput,
});
export type SetDespatchFreightPayload = typeof SetDespatchFreightPayload.Type;

/**
 * Whether a shipment reached the customer before, on or after the day it was due (docs/sales.md,
 * "On time"). `not_delivered`: refused or brought back, or still on its way with that day to come.
 */
export const DespatchTiming = Schema.Literals(["early", "on_time", "late", "not_delivered"]);
export type DespatchTiming = typeof DespatchTiming.Type;

/** One line of a despatch, for the despatch history (SOPe018). */
export const DespatchHistoryLine = Schema.Struct({
  despatchLineId: RowId,
  despatchNo: DespatchNo,
  despatchDate: IsoDate,
  status: DespatchStatus,
  customerCode: Schema.String,
  customerName: Schema.String,
  orderNo: RowId,
  lineNo: RowId,
  customerPo: Schema.String,
  partNo: Schema.String,
  /** The item's flags (Setup > Item flags): shown on the screens, never on the printed BOL. */
  flagIds: Schema.optionalKey(FlagIds),
  customerRef: Schema.String,
  description: Schema.String,
  /** The box style of the item's spec; null when it has none. */
  styleNo: Schema.NullOr(Schema.String),
  boughtIn: Schema.Boolean,
  /** When it was due: the call-off instalment's date, else the order line's. */
  dueOn: IsoDate,
  quantity: Schema.Number,
  timing: DespatchTiming,
  /** Days after the due date it arrived (negative when early); null when it was not delivered. */
  daysLate: Schema.NullOr(Schema.Int),
  /** Why it is late or not delivered (`notOnTimeText`); null when it is neither. */
  why: Schema.optionalKey(Schema.NullOr(NotOnTimeWhy)),
  /** The invoice line's goods value; null with no invoice line, or without `prices.view`. */
  value: Schema.NullOr(Schema.Number),
  /** The order's currency, which the value is in, and its rate (Canadian dollars per one unit). */
  currencyCode: Schema.String,
  exchangeRate: Schema.NullOr(Schema.Number),
  /**
   * The line's share of the despatch's net weight (gross when no net was recorded), by
   * quantity, in lb; null when the despatch has no weight.
   */
  weight: Schema.NullOr(Schema.Number),
});
export type DespatchHistoryLine = typeof DespatchHistoryLine.Type;

const despatchHistoryFilters = {
  /** Despatch dates from/to, inclusive. */
  from: Schema.optionalKey(IsoDate),
  to: Schema.optionalKey(IsoDate),
  customerCode: Schema.optionalKey(AccountCode),
  orderNo: Schema.optionalKey(RowId),
  despatchNo: Schema.optionalKey(RowId),
  /** Items of this box style. */
  styleNo: Schema.optionalKey(Schema.String),
  /** Only bought-in items. */
  boughtInOnly: Schema.optionalKey(Schema.Boolean),
  /** Only lines that arrived after their due date, or are past it and still not there. */
  lateOnly: Schema.optionalKey(Schema.Boolean),
  /** Cancelled despatches too. Default false. */
  includeCancelled: Schema.optionalKey(Schema.Boolean),
};

/** The shipped lines that were early, on time, late or not delivered against their due dates. */
export const DespatchTimingCounts = Schema.Struct({
  early: Schema.Int,
  onTime: Schema.Int,
  late: Schema.Int,
  notDelivered: Schema.Int,
  /**
   * How many deliveries were on time, of those On-time shipping counts for the same dates (up to
   * today at most), customer, order and items: each order line or call-off once, and not
   * before it is due (`OnTimeDelivery`). Null for one BOL, or the late ones alone. While `started`
   * is false (`onTimeStarted`) the counts are only of what is late now: not a share to show. Nor is there
   * one with nothing counted but what was carried over (`onTimeRate`).
   */
  share: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        onTime: Schema.Int,
        counted: Schema.Int,
        started: Schema.optionalKey(Schema.Boolean),
        /** Of `counted`, those late since before the first date (`carriedOver` in Summary.ts). */
        carriedOver: Schema.optionalKey(Schema.Int),
      }),
    ),
  ),
});
export type DespatchTimingCounts = typeof DespatchTimingCounts.Type;

export const ListDespatchHistoryPayload = Schema.Struct({
  ...despatchHistoryFilters,
  /** `date` (newest first, the default), `note` (by BOL) or `order` (by order and line). */
  sort: Schema.optionalKey(Schema.Literals(["date", "note", "order"])),
  ...Paging,
});
export type ListDespatchHistoryPayload = typeof ListDespatchHistoryPayload.Type;

/** A delivery requirement row to move: an order line, or one call-off instalment of it. */
export const RescheduleTarget = Schema.Struct({
  salesOrderLineId: RowId,
  /** The instalment to move; omit (or null) to move the order line's own due date. */
  callOffId: Schema.optionalKey(Schema.NullOr(RowId)),
});
export type RescheduleTarget = typeof RescheduleTarget.Type;

/**
 * Move several delivery requirements to a new due date in one go. An order line's job moves
 * with it when it can, as when the line is amended; each move is recorded on the line.
 */
export const RescheduleDeliveriesPayload = Schema.Struct({
  targets: Schema.Array(RescheduleTarget).check(Schema.isMinLength(1)),
  dueOn: IsoDate,
  /**
   * Why they moved. Unless the customer asked or the old date was a mistake, the date first
   * promised is kept for on-time shipping (docs/sales.md, "Moved dates"). Required of staff
   * without `orders.edit`.
   */
  reason: Schema.optionalKey(OrderDateReason),
  note: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(1000))),
  /** The customers have been told of the new date. */
  customerTold: Schema.optionalKey(Schema.Boolean),
});
export type RescheduleDeliveriesPayload = typeof RescheduleDeliveriesPayload.Type;

/** A note on a sales order. */
export const OrderNote = Schema.Struct({
  id: RowId,
  orderNo: RowId,
  note: Schema.String,
  /** The name of the member of staff who added it. */
  createdBy: Schema.NullOr(Schema.String),
  createdAt: Schema.Date,
});
export type OrderNote = typeof OrderNote.Type;

/* Draft despatch notes (OrderlineBOX PCKt027 / PCKt028) ---------------------------------- */

/** Draft note number, 1 on (apart from BOLs). */
export const DraftNo = RowId;

export const DraftDespatchStatus = Schema.Literals(["open", "confirmed", "cancelled"]);
export type DraftDespatchStatus = typeof DraftDespatchStatus.Type;

/** A line of a draft: what is to ship against one order line, without choosing pallets. */
export const DraftDespatchLineInput = Schema.Struct({
  salesOrderLineId: RowId,
  quantity: Positive.check(atMost("quantity")),
  /**
   * Close the order line on confirming even if less than outstanding ships. False when the shipper
   * said that the rest will follow; left out, nobody has said, and confirming asks.
   */
  completeLine: Schema.optionalKey(Schema.Boolean),
  /** As on `createDespatch`: omit for the earliest instalment owed, null for none. */
  callOffId: Schema.optionalKey(Schema.NullOr(RowId)),
  palletCount: Schema.optionalKey(
    Schema.Int.check(within("pallets")).check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  /** As on `createDespatch`: the line's pallets by size. */
  palletGroups: Schema.optionalKey(Schema.Array(TypedPalletGroup)),
  /** The supplier ships it straight to the customer (back-to-back). */
  dropShip: Schema.optionalKey(Schema.Boolean),
  /** As on `createDespatch`: the customer's PO for a line that has none, saved straight away. */
  customerPo: Schema.optionalKey(Schema.String),
});
export type DraftDespatchLineInput = typeof DraftDespatchLineInput.Type;

/**
 * Prepare a despatch for the warehouse to pick and load: the same header and lines as
 * `createDespatch`, saved without taking stock or raising the invoice. Each order line (or
 * call-off instalment) is on one open draft at most.
 */
export const CreateDraftDespatchPayload = Schema.Struct({
  customerCode: AccountCode,
  deliveryAddressId: Schema.optionalKey(RowId),
  moveOrdersToAddress: Schema.optionalKey(Schema.Boolean),
  /** The day it is to go. Defaults to today. */
  despatchDate: Schema.optionalKey(IsoDate),
  narrative: Schema.optionalKey(Schema.String),
  haulier: Schema.optionalKey(Schema.String),
  ...DeliveryTermsInput,
  ...CarrierDetailsInput,
  /** Defaults as on `createDespatch`: the board's blind tag, or "Always ship blind". */
  blind: Schema.optionalKey(Schema.Boolean),
  grossWeight: Schema.optionalKey(ShipmentMeasure),
  netWeight: Schema.optionalKey(ShipmentMeasure),
  volume: Schema.optionalKey(ShipmentMeasure),
  palletCount: Schema.optionalKey(
    Schema.Int.check(within("pallets")).check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  palletGroups: Schema.optionalKey(Schema.Array(TypedPalletGroup)),
  /** The trip whose drops it prepares; the BOL joins the trip when the draft is confirmed. */
  tripNo: Schema.optionalKey(RowId),
  /** As on `createDespatch`. */
  driverNote: Schema.optionalKey(DriverNoteInput),
  lines: Schema.Array(DraftDespatchLineInput).check(Schema.isMinLength(1)),
});
export type CreateDraftDespatchPayload = typeof CreateDraftDespatchPayload.Type;

/** A pallet to pick a draft line from: how many off it, and where it stands ("" when not said). */
export const DraftPick = Schema.Struct({
  palletId: RowId,
  quantity: Schema.Number,
  locationCode: Schema.String,
});
export type DraftPick = typeof DraftPick.Type;

/** A pallet an order line can ship from. */
export const LinePallet = Schema.Struct({
  palletId: RowId,
  /** What is on it now. */
  quantity: Schema.Number,
  locationCode: Schema.String,
  /** The job it is held for: the line's own. Null for free stock. */
  worksOrderNo: Schema.NullOr(RowId),
  /** Its place in walking order: by location (Setup's order), then pallet number. */
  walk: Schema.Int,
  /** The other open draft whose printed pick list names it; null when none does. */
  onDraftNo: Schema.NullOr(DraftNo),
});
export type LinePallet = typeof LinePallet.Type;

/** An order line's pallets, in the order stock is taken when nobody says which were loaded. */
export const OrderLinePallets = Schema.Struct({
  salesOrderLineId: RowId,
  pallets: Schema.Array(LinePallet),
});
export type OrderLinePallets = typeof OrderLinePallets.Type;

/** What is taken off a pallet. */
export interface PalletTake {
  readonly palletId: number;
  readonly quantity: number;
}

const hundredths = (value: number) => Math.round(value * 100);

/**
 * `quantity` off a line's pallets: what `chosen` takes first, cut or topped up from the end, then
 * `pallets` in their order. `taken` is what other lines take of the same pallets. Comes to less
 * than `quantity` when the pallets hold less.
 */
export const takePallets = (
  pallets: ReadonlyArray<Pick<LinePallet, "palletId" | "quantity">>,
  quantity: number,
  options: {
    readonly chosen?: ReadonlyArray<PalletTake>;
    readonly taken?: ReadonlyMap<number, number>;
  } = {},
): ReadonlyArray<PalletTake> => {
  let left = hundredths(quantity);
  const takes = new Map<number, number>();
  const take = (palletId: number, most: number) => {
    const pallet = pallets.find((p) => p.palletId === palletId);
    if (pallet === undefined || left <= 0) return;
    const already = takes.get(palletId) ?? 0;
    const free =
      hundredths(pallet.quantity) - hundredths(options.taken?.get(palletId) ?? 0) - already;
    const amount = Math.min(left, free, most);
    if (amount <= 0) return;
    takes.set(palletId, already + amount);
    left -= amount;
  };
  for (const c of options.chosen ?? []) take(c.palletId, hundredths(c.quantity));
  for (const p of pallets) take(p.palletId, Number.POSITIVE_INFINITY);
  return [...takes].map(([palletId, amount]) => ({ palletId, quantity: amount / 100 }));
};

export const DraftDespatchLine = Schema.Struct({
  salesOrderLineId: RowId,
  orderNo: RowId,
  lineNo: RowId,
  /** The order line's job (works order) number; null for bought-in or stock lines. */
  woNo: Schema.NullOr(RowId),
  customerPo: Schema.String,
  partNo: Schema.String,
  /** The item's flags (Setup > Item flags): shown on the screens, never on the printed BOL. */
  flagIds: Schema.optionalKey(FlagIds),
  customerRef: Schema.String,
  /** The order line's Delivery reference; "" when it has none. */
  deliveryRef: Schema.String,
  description: Schema.String,
  dueOn: IsoDate,
  callOffId: Schema.NullOr(RowId),
  callOffSeq: Schema.NullOr(Schema.Int),
  callOffReference: Schema.NullOr(Schema.String),
  /** The quantity no call-off instalment calls off. */
  unscheduled: Schema.Boolean,
  quantity: Schema.Number,
  palletCount: Schema.NullOr(Schema.Int),
  /** How it is to sit on them, as typed. */
  palletGroups: Schema.Array(PalletGroup),
  completeLine: Schema.Boolean,
  /** The shipper said, drafting it, that the rest of a line shipping short will follow. */
  restFollows: Schema.optionalKey(Schema.Boolean),
  dropShip: Schema.Boolean,
  /** As on `DespatchableLine`. */
  dropShipSupply: Schema.optionalKey(Schema.NullOr(DropShipSupply)),
  /** Of the line, what an invoice billed ahead and has not shipped: closed short, it is credited. */
  billedAheadQty: Schema.Number,
  /** What the order line still owes now. */
  outstanding: Schema.Number,
  /**
   * Stock on the line's job pallets and free pallets of the part now, less what the lines above it
   * on an open draft take.
   */
  inStock: Schema.Number,
  /**
   * The pallets to pick it from, in walking order (by location, then pallet number); none once the
   * draft is closed, or for goods the supplier ships direct. Which pallets: the ones its pick list
   * was printed with, else the line's job pallets, then the oldest free ones.
   */
  picks: Schema.Array(DraftPick),
  /** As on `DespatchableLine`. */
  piecesPerPallet: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  restJobNo: Schema.optionalKey(Schema.NullOr(RowId)),
  restPoNo: Schema.optionalKey(Schema.NullOr(RowId)),
  /** The line has other call-offs still to deliver, so it can't be closed on this one. */
  moreToDeliver: Schema.optionalKey(Schema.Boolean),
  /** The order line is no longer open (shipped, closed or cancelled since). */
  closed: Schema.Boolean,
});
export type DraftDespatchLine = typeof DraftDespatchLine.Type;

export const DraftDespatchSummary = Schema.Struct({
  draftNo: DraftNo,
  status: DraftDespatchStatus,
  customerCode: Schema.String,
  customerName: Schema.String,
  deliveryAddressId: Schema.NullOr(RowId),
  /** The delivery address's name, or "" for the account's own address. */
  deliverTo: Schema.String,
  despatchDate: IsoDate,
  totalQuantity: Schema.Number,
  lineCount: Schema.Int,
  palletCount: Schema.NullOr(Schema.Int),
  tripNo: Schema.NullOr(RowId),
  /** The BOL it became, once confirmed. */
  despatchNo: Schema.NullOr(DespatchNo),
  createdBy: Schema.NullOr(Schema.String),
  createdAt: Schema.Date,
  /** When the draft note was last printed, and by whom; null if never. */
  printedAt: Schema.NullOr(Schema.Date),
  printedBy: Schema.NullOr(Schema.String),
});
export type DraftDespatchSummary = typeof DraftDespatchSummary.Type;

/** As `DespatchDetail`, staff without `contacts.view` get the addresses by name only. */
export const DraftDespatch = Schema.Struct({
  ...DraftDespatchSummary.fields,
  moveOrdersToAddress: Schema.Boolean,
  narrative: Schema.String,
  haulier: Schema.String,
  blind: Schema.Boolean,
  /** The delivery terms keyed on the draft; the rest are the customer's when confirmed. */
  deliveryTerms: Schema.Struct(DeliveryTermsInput),
  /** The carrier's details keyed on the draft. */
  carrierDetails: Schema.Struct(CarrierDetailsInput),
  grossWeight: Schema.NullOr(Schema.Number),
  netWeight: Schema.NullOr(Schema.Number),
  volume: Schema.NullOr(Schema.Number),
  palletGroups: Schema.Array(PalletGroup),
  driverNote: Schema.String,
  /** When it is to arrive: the window keyed on the draft, else the board's, else the customer's. */
  deliveryWindow: DeliveryWindow,
  appointment: Schema.NullOr(DeliveryAppointment),
  /** What confirming it asks for: the customer told, the invoice sent (`shippingRulesFor`). */
  notifyBeforeShipping: Schema.Boolean,
  invoiceBeforeShipping: Schema.Boolean,
  cancelReason: Schema.String,
  closedAt: Schema.NullOr(Schema.Date),
  deliveryAddress: Schema.NullOr(DespatchAddress),
  invoiceAddress: PrintedAddress,
  deliveryInstructions: Schema.String,
  orderInstructions: Schema.Array(OrderInstructions),
  lines: Schema.Array(DraftDespatchLine),
});
export type DraftDespatch = typeof DraftDespatch.Type;

export const ListDraftDespatchesPayload = Schema.Struct({
  /** Default `open`. */
  status: Schema.optionalKey(DraftDespatchStatus),
  customerCode: Schema.optionalKey(AccountCode),
  ...Paging,
});
export type ListDraftDespatchesPayload = typeof ListDraftDespatchesPayload.Type;

/**
 * Confirm a draft (PCKt028): make its despatch and invoice with every check `createDespatch`
 * makes. Lines given replace the draft's quantities and pallets as picked; a draft line left
 * out does not ship.
 */
export const ConfirmDraftDespatchPayload = Schema.Struct({
  draftNo: DraftNo,
  /** Defaults to the draft's date. */
  despatchDate: Schema.optionalKey(IsoDate),
  /** A BOL number keyed by hand, as on `createDespatch`. */
  despatchNo: Schema.optionalKey(PositiveInt),
  lines: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        salesOrderLineId: RowId,
        quantity: Positive.check(atMost("quantity")),
        palletCount: Schema.optionalKey(
          Schema.Int.check(within("pallets")).check(Schema.isGreaterThanOrEqualTo(0)),
        ),
        /** The pallets loaded, as on `createDespatch`. Omit for the ones on the pick list. */
        pallets: Schema.optionalKey(Schema.Array(DespatchPalletInput).check(Schema.isMinLength(1))),
        completeLine: Schema.optionalKey(Schema.Boolean),
        /** As on `createDespatch`: the customer's PO for a line that has none. */
        customerPo: Schema.optionalKey(Schema.String),
      }),
    ).check(Schema.isMinLength(1)),
  ),
  grossWeight: Schema.optionalKey(ShipmentMeasure),
  netWeight: Schema.optionalKey(ShipmentMeasure),
  palletCount: Schema.optionalKey(
    Schema.Int.check(within("pallets")).check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  ...ShippingAnswers,
  idempotencyKey: Schema.optionalKey(Schema.NonEmptyString),
});
export type ConfirmDraftDespatchPayload = typeof ConfirmDraftDespatchPayload.Type;

/**
 * What whoever ships needs to know of the customer (Create BOL): how its goods go and when it
 * takes them, its standing instructions, what has to happen first, its credit status, and its
 * other addresses. Not its account: a shipper may not open the customer (`sales.view`).
 */
export class ShippingCustomer extends Schema.Class<ShippingCustomer>("ShippingCustomer")({
  code: CustomerCode,
  name: Schema.String,
  creditStatus: CreditStatus,
  /** Its orders need a PO, and its invoices can't be issued without one. */
  poRequired: Schema.Boolean,
  /** Printed on every BOL: its receiving hours, the dock to use. */
  deliveryInstructions: Schema.String,
  ...DeliveryTerms.fields,
  ...CarrierDefaults.fields,
  ...ShippingRules.fields,
  /** Its active delivery addresses, by number. */
  deliveryAddresses: Schema.Array(DeliveryAddress),
}) {}

/** What the invoice of a shipment not made yet would come to (`previewDespatchInvoice`). */
export const DespatchInvoicePreview = Schema.Struct({
  /**
   * Before tax, as the invoice shows it: goods, pallets, freight and the order's charges, less
   * what was billed ahead. Null when it can't be told: the lines can't ship as entered, there is
   * nothing to bill, or the user may not see prices.
   */
  goodsTotal: Schema.NullOr(Schema.Number),
  /** Of it, the pallets the goods go on. */
  palletTotal: Schema.Number,
  /** The invoice's currency, and its rate when that is not Canadian dollars. */
  currencyCode: Schema.String,
  exchangeRate: Schema.NullOr(Schema.Number),
});
export type DespatchInvoicePreview = typeof DespatchInvoicePreview.Type;

/**
 * Despatch notes: what can ship, shipping it (with its invoice), cancelling, printing blind,
 * and the signed proof of delivery; draft notes prepared for picking, then confirmed; the despatch history line by line; and from the delivery
 * requirements, moving due dates and noting orders.
 */
export class DespatchRpcs extends RpcGroup.make(
  Rpc.make("listDespatchableLines", {
    payload: ListDespatchableLinesPayload,
    success: Schema.Array(DespatchableLine),
  }),
  Rpc.make("pageDespatchableLines", {
    payload: PageDespatchableLinesPayload,
    success: ListPage(DespatchableLine),
  }),
  Rpc.make("createDespatch", {
    payload: CreateDespatchPayload,
    success: DespatchDetail,
    error: Schema.Union([
      NeedsConfirming,
      NotFound,
      InvalidState,
      ValidationFailed,
      InsufficientStock,
      OverShipment,
    ]),
  }),
  /** The customer as whoever ships to it needs it (Create BOL, confirming a draft). */
  Rpc.make("getShippingCustomer", {
    payload: { customerCode: CustomerCode },
    success: ShippingCustomer,
    error: CustomerNotFound,
  }),
  /** What the invoice `createDespatch` would raise comes to. Saves nothing. */
  Rpc.make("previewDespatchInvoice", {
    payload: CreateDespatchPayload,
    success: DespatchInvoicePreview,
  }),
  Rpc.make("cancelDespatch", {
    payload: { despatchNo: DespatchNo, reason: Schema.NonEmptyString },
    success: DespatchDetail,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("listDespatches", {
    payload: ListDespatchesPayload,
    success: Schema.Array(DespatchSummary),
  }),
  Rpc.make("pageDespatches", {
    payload: PageDespatchesPayload,
    success: ListPage(DespatchSummary),
  }),
  Rpc.make("getDespatch", {
    payload: { despatchNo: DespatchNo },
    success: DespatchDetail,
    error: NotFound,
  }),
  Rpc.make("setDespatchBlind", {
    payload: { despatchNo: DespatchNo, blind: Schema.Boolean },
    success: DespatchDetail,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** Fix the ship date, pallets, weights, volume or notes of a BOL not cancelled. */
  Rpc.make("correctDespatch", {
    payload: CorrectDespatchPayload,
    success: DespatchDetail,
    error: Schema.Union([NeedsConfirming, NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("setDespatchDelivery", {
    payload: SetDespatchDeliveryPayload,
    success: DespatchDetail,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("setDespatchFreight", {
    payload: SetDespatchFreightPayload,
    success: DespatchDetail,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * Say that a delivery problem needs no return and no credit, and why; `note: null` opens it
   * again. A problem a return or credit note already deals with is refused.
   */
  Rpc.make("resolveDeliveryProblem", {
    payload: {
      despatchNo: DespatchNo,
      note: Schema.NullOr(
        Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(RECEIPT_NOTE_MAX)),
      ),
    },
    success: DespatchDetail,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * A customer pickup is packed and waiting (or is not after all): the customer's rep, whoever
   * entered the order and its watchers are told, so someone tells the customer
   * (`emailPickupReady`). RL One never emails the customer by itself.
   */
  Rpc.make("setReadyForPickup", {
    payload: { despatchNo: DespatchNo, ready: Schema.Boolean },
    success: DespatchDetail,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("uploadProofOfDelivery", {
    payload: UploadProofOfDeliveryPayload,
    success: ProofOfDelivery,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * The signed copies of these BOLs are kept on paper (or are not after all), so they stop
   * counting as missing. One with a proof uploaded is left as it is. `changed`: those it marked.
   */
  Rpc.make("setProofOnFile", {
    payload: {
      despatchNos: Schema.Array(DespatchNo).check(
        Schema.isMinLength(1),
        Schema.isMaxLength(MAX_PROOFS_ON_FILE),
      ),
      onFile: Schema.Boolean,
    },
    success: Schema.Struct({ changed: Schema.Array(Schema.Int) }),
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Whether the customer can open the uploaded proof from their order-status page. Our driver's
   * own receipt is refused: the customer already gets a copy of that, without the photo.
   */
  Rpc.make("setProofForCustomer", {
    payload: { despatchNo: DespatchNo, customerMaySee: Schema.Boolean },
    success: ProofOfDelivery,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Email the customer's copy of the proof of delivery (signature, never the photo) from
   * orders@rlpackaging.ca, now: for a delivery that was short, damaged or refused, once the
   * office has spoken to the customer, or to send an all-good one again. Only a delivery our
   * driver confirmed in driver mode, to a customer switched on (`InvalidState` otherwise).
   * Every attempt is kept: with no email address, staging holding it back or Microsoft
   * refusing, `email` says why nothing went out.
   */
  Rpc.make("emailProofOfDelivery", {
    payload: { despatchNo: DespatchNo },
    success: ProofEmailed,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** The signed receipt of a record that was changed (`PastDelivery.hasReceipt`). */
  Rpc.make("getPastReceipt", {
    payload: { despatchNo: DespatchNo, pastDeliveryId: RowId },
    success: ProofOfDeliveryFile,
    error: NotFound,
  }),
  /**
   * `forCustomer`: the proof as the customer may be sent it, to go with an invoice. A scan is
   * the same; our driver's receipt becomes the customer's copy (the signature, without the
   * photo, the location or the driver's note), and `NotFound` when the phone drew none.
   */
  Rpc.make("getProofOfDelivery", {
    payload: { despatchNo: DespatchNo, forCustomer: Schema.optionalKey(Schema.Boolean) },
    success: ProofOfDeliveryFile,
    error: NotFound,
  }),
  Rpc.make("listDespatchHistory", {
    payload: ListDespatchHistoryPayload,
    success: Schema.Array(DespatchHistoryLine),
  }),
  /** How many of the lines `listDespatchHistory` finds went early, on time and late. */
  Rpc.make("despatchTimingCounts", {
    payload: despatchHistoryFilters,
    success: DespatchTimingCounts,
  }),
  /** `listDespatchHistory` a page at a time, with no cap. */
  Rpc.make("pageDespatchHistory", {
    payload: { ...ListDespatchHistoryPayload.fields, ...PageRequest },
    success: ListPage(DespatchHistoryLine),
  }),
  Rpc.make("rescheduleDeliveries", {
    payload: RescheduleDeliveriesPayload,
    /** How many rows moved. */
    success: Schema.Struct({ moved: Schema.Int }),
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("listOrderNotes", {
    payload: { orderNo: RowId },
    success: Schema.Array(OrderNote),
  }),
  Rpc.make("addOrderNote", {
    payload: {
      orderNo: RowId,
      note: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2000)),
    },
    success: OrderNote,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
  /** The pallets each order line can ship from, for whoever says which were loaded. */
  Rpc.make("listLinePallets", {
    payload: {
      salesOrderLineIds: Schema.Array(RowId).check(Schema.isMinLength(1), Schema.isMaxLength(500)),
      /** The draft being confirmed: its own pick list is not another's. */
      draftNo: Schema.optionalKey(DraftNo),
    },
    success: Schema.Array(OrderLinePallets),
  }),
  Rpc.make("createDraftDespatch", {
    payload: CreateDraftDespatchPayload,
    success: DraftDespatch,
    error: Schema.Union([NeedsConfirming, NotFound, InvalidState, ValidationFailed, OverShipment]),
  }),
  Rpc.make("listDraftDespatches", {
    payload: ListDraftDespatchesPayload,
    success: Schema.Array(DraftDespatchSummary),
  }),
  /** `listDraftDespatches` a page at a time, with no cap. */
  Rpc.make("pageDraftDespatches", {
    payload: { ...ListDraftDespatchesPayload.fields, ...PageRequest },
    success: ListPage(DraftDespatchSummary),
  }),
  Rpc.make("getDraftDespatch", {
    payload: { draftNo: DraftNo },
    success: DraftDespatch,
    error: NotFound,
  }),
  Rpc.make("confirmDraftDespatch", {
    payload: ConfirmDraftDespatchPayload,
    success: DespatchDetail,
    error: Schema.Union([
      NeedsConfirming,
      NotFound,
      InvalidState,
      ValidationFailed,
      InsufficientStock,
      OverShipment,
    ]),
  }),
  /** Record that an open draft note was printed (Print BOL on the delivery board). */
  Rpc.make("markDraftDespatchPrinted", {
    payload: { draftNo: DraftNo },
    success: DraftDespatchSummary,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("cancelDraftDespatch", {
    payload: { draftNo: DraftNo, reason: Schema.NonEmptyString },
    success: DraftDespatch,
    error: Schema.Union([NotFound, InvalidState]),
  }),
).middleware(Authentication) {}
