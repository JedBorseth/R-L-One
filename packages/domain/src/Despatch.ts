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
 * A despatch (the BOL) ships finished stock against open order lines of one customer: it takes the
 * stock off pallets, closes fully shipped lines and raises its invoice in one transaction. BOLs are
 * numbered 600001+, invoices 500000+.
 */

/** One brought over from OrderlineBOX shares its number with its invoice. */
export const DespatchNo = RowId;

export const DespatchStatus = Schema.Literals(despatchStatuses);
export type DespatchStatus = typeof DespatchStatus.Type;

/**
 * `on_file`: signed on paper, in the office's file. `not_needed`: the BOL is cancelled, or the load
 * was refused or came back.
 */
export const ProofStatus = Schema.Literals(["uploaded", "on_file", "missing", "not_needed"]);
export type ProofStatus = typeof ProofStatus.Type;

export const MAX_PROOFS_ON_FILE = 500;

/** In lb or ft³: far over any truck, so a slip of the keys. */
export const MAX_SHIPMENT_MEASURE = 9_999_999;
const ShipmentMeasure = NonNegative.check(Schema.isLessThanOrEqualTo(MAX_SHIPMENT_MEASURE));

export const DespatchableLine = Schema.Struct({
  salesOrderLineId: RowId,
  orderNo: RowId,
  lineNo: RowId,
  customerCode: Schema.String,
  customerName: Schema.String,
  /**
   * Despatch refuses an account on stop (docs/quote-to-invoice-gaps.md 6.7). Null without
   * `contacts.view`, which also leaves `deliveryAddressCity` "".
   */
  creditStatus: Schema.NullOr(CreditStatus),
  /** To be paid for first, and not (`OrderPrepayment.due`): a BOL is refused. */
  prepaymentDue: Schema.Boolean,
  partPaid: Schema.Boolean,
  /** Who gave the credit override that lets the next shipment through though they are on stop. */
  stopOverriddenBy: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** The line's, or the order's when it has none. */
  customerPo: Schema.String,
  /** Null for the account's own address, as are its name, number and city. */
  deliveryAddressId: Schema.NullOr(RowId),
  /** "" when the address has no name. */
  deliveryAddressName: Schema.NullOr(Schema.String),
  deliveryAddressNumber: Schema.NullOr(Schema.Int),
  deliveryAddressCity: Schema.NullOr(Schema.String),
  partId: RowId,
  partNo: Schema.String,
  /** Shown on the screens, never on the printed BOL. */
  flagIds: Schema.optionalKey(FlagIds),
  description: Schema.String,
  dueOn: IsoDate,
  quantity: Schema.Number,
  despatchedQty: Schema.Number,
  /** Invoiced and not shipped: closed short, it is credited. */
  billedAheadQty: Schema.Number,
  outstanding: Schema.Number,
  worksOrderNo: Schema.NullOr(RowId),
  /** On open pallets of the line's job. */
  allocatedStock: Schema.Number,
  /** On open pallets not allocated to any job: other lines may be waiting for it too. */
  freeStock: Schema.Number,
  /**
   * Of `outstanding`: its job's pallets, then the free stock the item's earlier deliveries leave.
   * Added up over lines it is never more than is there. All of it when the supplier ships it
   * direct.
   */
  readyQty: Schema.Number,
  /**
   * A line with a call-off schedule shows one row per instalment still to deliver, its date as
   * `dueOn` and its balance as `outstanding`, then one (`unscheduled`) for what no instalment calls
   * off.
   */
  callOffId: Schema.NullOr(RowId),
  callOffSeq: Schema.NullOr(Schema.Int),
  callOffReference: Schema.NullOr(Schema.String),
  /** What no instalment of a line with a schedule calls off. */
  unscheduled: Schema.Boolean,
  /**
   * May ship against the order line now, whatever the call-off: what is left plus the over/under
   * allowance.
   */
  maxQuantity: Schema.Number,
  /** In percent: 0 for an exact-quantity line. */
  overUnderPct: Schema.Number,
  /** The delivery address's, else the account's; "" without `contacts.view`. So is `postcode`. */
  city: Schema.String,
  postcode: Schema.String,
  customerRef: Schema.String,
  /** For the outstanding quantity; null when the item has no quantity per pallet. */
  palletsRequired: Schema.NullOr(Schema.Int),
  /**
   * At the line's price (a lot price counts whole until the line first ships). Null without
   * `prices.view`.
   */
  outstandingValue: Schema.NullOr(Schema.Number),
  /** The order's, which the value is in; the rate is Canadian dollars per one unit. */
  currencyCode: Schema.String,
  exchangeRate: Schema.NullOr(Schema.Number),
  orderNoteCount: Schema.Int,
  /** Of the order; "" when it has none. */
  specialInstructions: Schema.String,
  /** No over/under is allowed. */
  exactQty: Schema.Boolean,
  /** A `pallet_type` code; null when its spec gives none. */
  palletTypeCode: Schema.NullOr(Schema.String),
  /** From its blank and board; null when its board has no weight. */
  unitWeightLb: Schema.NullOr(Schema.Number),
  /** Why it has none, to tell the shipper. */
  noWeight: Schema.optionalKey(
    Schema.NullOr(Schema.Literals(["board_weight", "laminated", "no_board", "no_size"])),
  ),
  board: Schema.optionalKey(Schema.NullOr(Schema.String)),
  piecesPerPallet: Schema.NullOr(Schema.Int),
  /** The open draft this order line and call-off is on, if any. */
  draftNo: Schema.NullOr(RowId),
  /**
   * The back-to-back PO whose supplier delivers it straight to the customer, so it can be
   * despatched with no stock.
   */
  dropShipPoNo: Schema.NullOr(RowId),
  /** Whether its supplier was sent that PO, and what it delivered. */
  dropShipSupply: Schema.optionalKey(Schema.NullOr(DropShipSupply)),
  /** The job still open that will make the rest of the line, or one split off it. */
  restJobNo: Schema.optionalKey(Schema.NullOr(RowId)),
  /** The back-to-back PO still to bring more of it. */
  restPoNo: Schema.optionalKey(Schema.NullOr(RowId)),
  /** The planned trip the order line is on. */
  tripNo: Schema.NullOr(RowId),
  /** The one the order's last BOL to this address went by. */
  lastCarrier: Schema.NullOr(LastCarrier),
  /** What has to happen before it ships (`shippingRulesFor`). */
  notifyBeforeShipping: Schema.Boolean,
  invoiceBeforeShipping: Schema.Boolean,
  /** Its BOL starts from these (`deliveryPlanOf`). */
  marks: BoardMarks,
});
export type DespatchableLine = typeof DespatchableLine.Type;

/**
 * How many pallets go when `takes` come off a line's stock pallets and one holds more than the item
 * goes on a pallet: goods booked in as one lump, which counts as many as the item's per pallet
 * makes of what comes off it. Undefined when the stock pallets say it themselves.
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
  orderNo: Schema.optionalKey(RowId),
  dueFrom: Schema.optionalKey(IsoDate),
  dueTo: Schema.optionalKey(IsoDate),
  /** Null for the account's own address. */
  deliveryAddressId: Schema.optionalKey(Schema.NullOr(RowId)),
  /**
   * Also lines with no stock to ship (default false). Those a supplier delivers direct are always
   * listed.
   */
  includeWithoutStock: Schema.optionalKey(Schema.Boolean),
  tripNo: Schema.optionalKey(RowId),
  /** True lists only rows on an open draft, false only rows on none. */
  onDraft: Schema.optionalKey(Schema.Boolean),
  ...FollowFilters,
  ...Paging,
});
export type ListDespatchableLinesPayload = typeof ListDespatchableLinesPayload.Type;

export const DespatchPalletInput = Schema.Struct({
  palletId: RowId,
  quantity: Positive.check(atMost("quantity")),
});

/** `pallets` pallets of `quantity` each. */
export const PalletGroup = Schema.Struct({
  pallets: PositiveInt,
  quantity: Positive,
});
export type PalletGroup = typeof PalletGroup.Type;

/** As typed: no more than there can be (`LIMITS`). */
const TypedPalletGroup = Schema.Struct({
  pallets: PositiveInt.check(atMost("pallets")),
  quantity: Positive.check(atMost("quantity")),
});

const PalletCountInput = Schema.optionalKey(
  Schema.Int.check(within("pallets")).check(Schema.isGreaterThanOrEqualTo(0)),
);

export const DespatchLineInput = Schema.Struct({
  salesOrderLineId: RowId,
  quantity: Positive.check(atMost("quantity")),
  /** Close the order line even if less than outstanding ships. */
  completeLine: Schema.optionalKey(Schema.Boolean),
  /**
   * Omit for the earliest instalment still outstanding; null delivers quantity no instalment calls
   * off.
   */
  callOffId: Schema.optionalKey(Schema.NullOr(RowId)),
  /**
   * The pallets loaded, adding up to `quantity`. Omit to take those on the line's printed pick
   * list, then its job pallets, then free pallets of the part, oldest first.
   */
  pallets: Schema.optionalKey(Schema.Array(DespatchPalletInput).check(Schema.isMinLength(1))),
  /** Defaults to `palletGroups`' pallets. */
  palletCount: PalletCountInput,
  /** They must hold the line's quantity, and make its `palletCount`. */
  palletGroups: Schema.optionalKey(Schema.Array(TypedPalletGroup)),
  /**
   * The supplier ships it straight to the customer: no stock is taken. Only for a line on a
   * back-to-back PO that delivers there.
   */
  dropShip: Schema.optionalKey(Schema.Boolean),
  /**
   * For an order line that has none: saved on the line, so the BOL and its invoice carry it.
   * Refused when the line has another.
   */
  customerPo: Schema.optionalKey(Schema.String),
});

/** How a consignment goes and what it is, on a despatch and on a draft of one. */
const consignmentFields = {
  /** Defaults to today. Also the invoice date. */
  despatchDate: Schema.optionalKey(IsoDate),
  narrative: Schema.optionalKey(Schema.String),
  haulier: Schema.optionalKey(Schema.String),
  /** Each of these defaults to the customer's. */
  ...DeliveryTermsInput,
  ...CarrierDetailsInput,
  /**
   * Print the BOL without RL Packaging's name, logo or address. Defaults to blind when a delivery
   * on it is tagged blind on the board or the address always ships blind (`startsBlind`). Needs a
   * delivery address with a name: a blind note never names the customer.
   */
  blind: Schema.optionalKey(Schema.Boolean),
  /** Weights in lb, volume in ft³, printed on the invoice. */
  grossWeight: Schema.optionalKey(ShipmentMeasure),
  netWeight: Schema.optionalKey(ShipmentMeasure),
  volume: Schema.optionalKey(ShipmentMeasure),
  /** Defaults to the groups' or the lines' pallets. */
  palletCount: PalletCountInput,
  /** Must add up to the quantity despatched, and their pallets to `palletCount`. */
  palletGroups: Schema.optionalKey(Schema.Array(TypedPalletGroup)),
};

export const CreateDespatchPayload = Schema.Struct({
  customerCode: AccountCode,
  /**
   * Defaults to the lines' delivery address, which must be one and the same: this, when they have
   * one.
   */
  deliveryAddressId: Schema.optionalKey(RowId),
  /**
   * Move the lines' orders to `deliveryAddressId` (all their lines, but those with a ship-to of
   * their own). Without it the lines must already deliver there.
   */
  moveOrdersToAddress: Schema.optionalKey(Schema.Boolean),
  /**
   * Keyed by hand, for a note written out on paper: unused, and below the next number of the
   * series. Omit to number it automatically.
   */
  despatchNo: Schema.optionalKey(PositiveInt),
  ...consignmentFields,
  /** A retried request with the same key returns the despatch already made. */
  idempotencyKey: Schema.optionalKey(Schema.NonEmptyString),
  /** The freight its invoice bills. Omit for what the freight settings give; null adds none. */
  freight: Schema.optionalKey(Schema.NullOr(FreightLineInput)),
  /**
   * Why freight is billed on a Collect or Third party load (`othersPayFreight`): needed with
   * `freight`, and the settings add none there.
   */
  freightReason: FreightReasonInput,
  /** The BOL goes on this trip as its last stop. It must still be planned, and our own truck's. */
  tripNo: Schema.optionalKey(RowId),
  ...ShippingAnswers,
  /** Never printed on the BOL. Defaults to the ship-to's or customer's. */
  driverNote: Schema.optionalKey(DriverNoteInput),
  lines: Schema.Array(DespatchLineInput).check(Schema.isMinLength(1)),
});
export type CreateDespatchPayload = typeof CreateDespatchPayload.Type;

export const DespatchPallet = Schema.Struct({
  palletId: RowId,
  /** Taken off it for this line. */
  quantity: Schema.Number,
  /** On the pallet now: one partly shipped needs a new load tag with this count. */
  leftOnPallet: Schema.optionalKey(Schema.Number),
  /**
   * The job that booked the pallet in, whose labels print its load tag; null for stock added by
   * hand, received or returned.
   */
  madeByWoNo: Schema.optionalKey(Schema.NullOr(RowId)),
});

export const DespatchLine = Schema.Struct({
  id: RowId,
  /** How many of `quantity` credit notes took back themselves: no longer there to return. */
  backOnCredits: Schema.optionalKey(Schema.Number),
  salesOrderLineId: RowId,
  orderNo: RowId,
  lineNo: RowId,
  woNo: Schema.NullOr(RowId),
  customerPo: Schema.String,
  partId: RowId,
  partNo: Schema.String,
  /** Shown on the screens, never on the printed BOL. */
  flagIds: Schema.optionalKey(FlagIds),
  specNo: Schema.NullOr(ItemNo),
  versionNo: Schema.NullOr(Schema.Int),
  customerRef: Schema.String,
  description: Schema.String,
  /** When this shipment was due (docs/sales.md, "Call-offs"). */
  dueOn: IsoDate,
  orderedQty: Schema.Number,
  quantity: Schema.Number,
  /** On BOLs made before this one, cancelled ones left out. */
  shippedBefore: Schema.Number,
  /** After this BOL; 0 when it closed the line. */
  toFollow: Schema.Number,
  /** A dock booking, or the customer's release number. */
  deliveryRef: Schema.String,
  completeLine: Schema.Boolean,
  callOff: Schema.NullOr(
    Schema.Struct({ id: RowId, seq: Schema.Int, dueOn: IsoDate, reference: Schema.String }),
  ),
  /** The goods go on one-way pallets. */
  disposablePallets: Schema.Boolean,
  pallets: Schema.Array(DespatchPallet),
  /** Null when not recorded. */
  palletCount: Schema.NullOr(Schema.Int),
  /**
   * As typed, else from the stock pallets when their number is the line's. Empty when not known.
   */
  palletGroups: Schema.Array(PalletGroup),
  /** The supplier shipped it straight to the customer: no stock was taken. */
  dropShip: Schema.Boolean,
  /** The PO of a drop-ship whose line is still open: receiving it as delivered closes the line. */
  openSupplierPoNo: Schema.NullOr(RowId),
  /** Of a drop-ship, by its PO's receipts; null for our own goods. */
  supplierArrived: Schema.optionalKey(Schema.NullOr(Schema.Number)),
});
export type DespatchLine = typeof DespatchLine.Type;

export const DespatchSummary = Schema.Struct({
  despatchNo: DespatchNo,
  status: DespatchStatus,
  customerCode: Schema.String,
  customerName: Schema.String,
  deliveryAddressId: Schema.NullOr(RowId),
  /** The POs its lines are for. */
  customerPos: Schema.Array(Schema.String),
  despatchDate: IsoDate,
  narrative: Schema.String,
  /** When a carrier takes it. */
  haulier: Schema.String,
  ...DeliveryTerms.fields,
  /** All of it straight to the customer: no truck of ours takes it. */
  supplierDelivers: Schema.optionalKey(Schema.Boolean),
  /** In lb, and ft³; null when not recorded. */
  grossWeight: Schema.NullOr(Schema.Number),
  netWeight: Schema.NullOr(Schema.Number),
  volume: Schema.NullOr(Schema.Number),
  palletCount: Schema.NullOr(Schema.Int),
  palletGroups: Schema.Array(PalletGroup),
  totalQuantity: Schema.Number,
  lineCount: Schema.Int,
  invoiceNo: Schema.NullOr(RowId),
  invoiceStatus: Schema.NullOr(InvoiceStatus),
  /** In the invoice's currency. Null too without `prices.view`. */
  invoiceTotal: Schema.NullOr(Schema.Number),
  /** Canadian dollars to one of the invoice's currency; null in Canadian dollars. */
  invoiceExchangeRate: Schema.NullOr(Schema.Number),
  /** Without an invoice, the customer's. */
  invoiceCurrencyCode: Schema.String,
  createdAt: Schema.Date,
  blind: Schema.Boolean,
  /** It needs customs paperwork (`isCrossBorder`). */
  crossBorder: Schema.Boolean,
  proofUploadedAt: Schema.NullOr(Schema.Date),
  proofStatus: ProofStatus,
  /** The delivery trip it is a stop on. */
  tripNo: Schema.NullOr(Schema.Int),
  tripDate: Schema.NullOr(IsoDate),
  /** Null when nothing went wrong. */
  deliveryProblem: Schema.NullOr(DeliveryProblem),
  /** When a pickup was said to be packed and waiting for the customer. */
  readyForPickupAt: Schema.NullOr(Schema.Date),
});
export type DespatchSummary = typeof DespatchSummary.Type;

export const ProofContentType = Schema.Literals([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
]);
export type ProofContentType = typeof ProofContentType.Type;

export const PROOF_MAX_BYTES = 5 * 1024 * 1024;

export const ProofOfDelivery = Schema.Struct({
  fileName: Schema.String,
  contentType: ProofContentType,
  sizeBytes: Schema.Int,
  uploadedBy: Schema.NullOr(Schema.String),
  uploadedAt: Schema.Date,
  /**
   * On their order-status page. Null for our driver's receipt: they get a copy of their own,
   * without the photo.
   */
  customerMaySee: Schema.NullOr(Schema.Boolean),
});

export const ProofOfDeliveryFile = Schema.Struct({
  ...ProofOfDelivery.fields,
  data: Schema.Uint8ArrayFromBase64,
});
export type ProofOfDeliveryFile = typeof ProofOfDeliveryFile.Type;

export const UploadProofOfDeliveryPayload = Schema.Struct({
  despatchNo: RowId,
  fileName: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  contentType: ProofContentType,
  /** At most `PROOF_MAX_BYTES`. */
  data: Schema.Uint8ArrayFromBase64,
  /** From their order-status page. Default false. */
  customerMaySee: Schema.optionalKey(Schema.Boolean),
});
export type UploadProofOfDeliveryPayload = typeof UploadProofOfDeliveryPayload.Type;

/**
 * Boxes ship whole. A part of one is only let through where the quantity still left has one, which
 * some old records do.
 */
export const isWholeEnough = (quantity: number, left: number) =>
  Number.isInteger(quantity) || !Number.isInteger(left);
/** `ref` is the order line ("300245/1"). */
export const partBoxText = (ref: string, quantity: number) =>
  `Order ${ref}: ${quantity} is not a whole number. Boxes ship whole.`;

/** More than the order line's outstanding quantity plus its over/under allowance. */
export class OverShipment extends Schema.TaggedError<OverShipment>()("OverShipment", {
  orderNo: Schema.Number,
  lineNo: Schema.Number,
  requested: Schema.Number,
  /** The most this despatch may ship. */
  allowed: Schema.Number,
  orderedQty: Schema.Number,
  overUnderPct: Schema.Number,
}) {}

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
  /** "" for nobody, and without `contacts.view`. */
  contactName: Schema.String,
});

/**
 * An email of a proof of delivery, or an attempt that did not go out (docs/email.md, "Proof of
 * delivery"). `automatic` when RL One sent it once our driver confirmed an all-good delivery.
 */
export const ProofEmail = Schema.Struct({
  id: PositiveInt,
  automatic: Schema.Boolean,
  /** Empty without `contacts.view`, and when there was nobody. */
  recipients: Schema.Array(Schema.String),
  /** Staging emails only @rlpackaging.ca addresses. */
  withheld: Schema.Array(Schema.String),
  subject: Schema.String,
  outcome: EmailOutcome,
  /** Why it was logged only or failed; empty when it went to everyone. */
  detail: Schema.String,
  sentAt: Schema.Date,
  sentByName: Schema.NullOr(Schema.String),
});
export type ProofEmail = typeof ProofEmail.Type;

export const PROOF_EMAIL_NO_ADDRESS = "Proof of delivery not emailed: no email address";

/**
 * Only for a delivery confirmed in driver mode, with the customer's copy the phone drew (the
 * signature, never the photo), to a customer switched on (docs/transport.md).
 */
export const ProofEmailing = Schema.Struct({
  customerOn: Schema.Boolean,
  /** False for a carrier's signed BOL uploaded as a scan, and before the delivery. */
  hasCustomerCopy: Schema.Boolean,
  /**
   * The delivery address's contact email, else who ordered, else the contact on its item. Null when
   * none has one; "" without `contacts.view`.
   */
  recipient: Schema.NullOr(Schema.String),
  emails: Schema.Array(ProofEmail),
});
export type ProofEmailing = typeof ProofEmailing.Type;

/**
 * Without `contacts.view` both addresses have only their names, and the delivery instructions no
 * phone numbers or emails.
 */
export const DespatchDetail = Schema.Struct({
  ...DespatchSummary.fields,
  deliveryAddress: Schema.NullOr(DespatchAddress),
  /** The goods go here when `deliveryAddress` is null. */
  invoiceAddress: PrintedAddress,
  ...CarrierDetails.fields,
  /** The customer's standing ones, printed on the BOL as `orderInstructions` are. */
  deliveryInstructions: Schema.String,
  orderInstructions: Schema.Array(OrderInstructions),
  lines: Schema.Array(DespatchLine),
  proofOfDelivery: Schema.NullOr(ProofOfDelivery),
  delivery: Schema.NullOr(StopDelivery),
  /** Attempts not delivered, and records changed since, oldest first (`cameBack`). */
  pastDeliveries: Schema.Array(PastDelivery),
  /**
   * The pallets its invoice bills; null when no order on it charges for them, or there is no
   * invoice.
   */
  palletsBilled: Schema.NullOr(Schema.Number),
  /** What its invoice bills; null for none (docs/transport.md). */
  freight: Schema.NullOr(FreightLine),
  /** Why it bills freight though somebody else pays the carrier; else "". */
  freightReason: Schema.optionalKey(Schema.String),
  /** This BOL, and its papers, keep the old one. */
  addressChangedSince: Schema.optionalKey(Schema.Boolean),
  /** For the commercial invoice; null when it ships within Canada. */
  customs: Schema.NullOr(DespatchCustoms),
  proofEmailing: ProofEmailing,
  /** On the trip sheet and in driver mode, never on the BOL or invoice. */
  driverNote: Schema.String,
  /** From the delivery board when it was made (`deliveryPlanOf`). */
  appointment: Schema.NullOr(DeliveryAppointment),
  boardTags: Schema.Array(Schema.String),
  customerNotified: Schema.Boolean,
  invoiceSentFirst: Schema.Boolean,
  /** Who said the pickup is ready. */
  readyForPickupBy: Schema.NullOr(Schema.String),
  /** The signed copy is kept on paper. */
  proofOnFile: Schema.NullOr(Schema.Struct({ at: Schema.Date, by: Schema.NullOr(Schema.String) })),
});
export type DespatchDetail = typeof DespatchDetail.Type;

const palletCountInput = Schema.NullOr(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: LIMITS.pallets })),
);

/**
 * What was typed wrong on a BOL, put right without cancelling it (docs/transport.md, "Correcting a
 * BOL"). Null clears a field. What shipped, and to whom, still takes a cancel or a return.
 */
export const CorrectDespatchPayload = Schema.Struct({
  despatchNo: DespatchNo,
  ...Opened,
  /** Its invoice's date too, so refused once that is issued. */
  despatchDate: Schema.optionalKey(IsoDate),
  grossWeight: Schema.optionalKey(Schema.NullOr(ShipmentMeasure)),
  netWeight: Schema.optionalKey(Schema.NullOr(ShipmentMeasure)),
  volume: Schema.optionalKey(Schema.NullOr(ShipmentMeasure)),
  palletCount: Schema.optionalKey(palletCountInput),
  /** A line left out stays. */
  linePallets: Schema.optionalKey(
    Schema.Array(Schema.Struct({ despatchLineId: RowId, palletCount: palletCountInput })),
  ),
  /** A pending invoice with the same notes follows. */
  narrative: Schema.optionalKey(Schema.String),
  /** Not printed, so it changes nothing the customer has. */
  driverNote: Schema.optionalKey(DriverNoteInput),
  /**
   * Bill the new pallets on its pending invoice, and work out again any freight the settings gave
   * it. Default false; ignored once the invoice is issued.
   */
  updateInvoice: Schema.optionalKey(Schema.Boolean),
});
export type CorrectDespatchPayload = typeof CorrectDespatchPayload.Type;

const despatchFilters = {
  /** Despatches with a line of this sales order. */
  orderNo: Schema.optionalKey(RowId),
  /** Inclusive. */
  from: Schema.optionalKey(IsoDate),
  to: Schema.optionalKey(IsoDate),
  /** Only those whose signed proof of delivery is still missing (`ProofStatus`). */
  missingProof: Schema.optionalKey(Schema.Boolean),
};

export const ListDespatchesPayload = Schema.Struct({
  customerCode: Schema.optionalKey(AccountCode),
  status: Schema.optionalKey(DespatchStatus),
  ...despatchFilters,
  deliveryMethod: Schema.optionalKey(DeliveryMethod),
  ...Paging,
});
export type ListDespatchesPayload = typeof ListDespatchesPayload.Type;

export const despatchSorts = ["despatchNo", "despatchDate", "customer"] as const;

/** Newest first unless `sort` says otherwise. */
export const PageDespatchesPayload = Schema.Struct({
  customerCode: Schema.optionalKey(AccountCode),
  /** Despatch, invoice, customer PO or PRO number, customer code or name contains it. */
  search: Schema.optionalKey(Schema.String),
  statuses: Schema.optionalKey(Schema.Array(DespatchStatus)),
  ...despatchFilters,
  /** Whose delivery problem nobody has dealt with yet. */
  openProblem: Schema.optionalKey(Schema.Boolean),
  /** Customer pickups marked ready and not collected yet. */
  readyForPickup: Schema.optionalKey(Schema.Boolean),
  sort: Schema.optionalKey(ListSort(despatchSorts)),
  ...PageRequest,
});
export type PageDespatchesPayload = typeof PageDespatchesPayload.Type;

/** Fields left out stay as they are. */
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
 * Against the day it was due (docs/sales.md, "On time"). `not_delivered`: refused or brought back,
 * or still on its way with that day to come.
 */
export const DespatchTiming = Schema.Literals(["early", "on_time", "late", "not_delivered"]);
export type DespatchTiming = typeof DespatchTiming.Type;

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
  /** Shown on the screens, never on the printed BOL. */
  flagIds: Schema.optionalKey(FlagIds),
  customerRef: Schema.String,
  description: Schema.String,
  /** Null when it has none. */
  styleNo: Schema.NullOr(Schema.String),
  boughtIn: Schema.Boolean,
  dueOn: IsoDate,
  quantity: Schema.Number,
  timing: DespatchTiming,
  /** Days after the due date (negative when early); null when not delivered. */
  daysLate: Schema.NullOr(Schema.Int),
  /** For one late or not delivered (`notOnTimeText`). */
  why: Schema.optionalKey(Schema.NullOr(NotOnTimeWhy)),
  /** Goods only; null with no invoice line, or without `prices.view`. */
  value: Schema.NullOr(Schema.Number),
  /** The order's, which the value is in; the rate is Canadian dollars per one unit. */
  currencyCode: Schema.String,
  exchangeRate: Schema.NullOr(Schema.Number),
  /**
   * In lb: the line's share, by quantity, of the despatch's net weight, or gross when no net was
   * recorded.
   */
  weight: Schema.NullOr(Schema.Number),
});
export type DespatchHistoryLine = typeof DespatchHistoryLine.Type;

const despatchHistoryFilters = {
  /** Despatch dates, inclusive. */
  from: Schema.optionalKey(IsoDate),
  to: Schema.optionalKey(IsoDate),
  customerCode: Schema.optionalKey(AccountCode),
  orderNo: Schema.optionalKey(RowId),
  despatchNo: Schema.optionalKey(RowId),
  styleNo: Schema.optionalKey(Schema.String),
  boughtInOnly: Schema.optionalKey(Schema.Boolean),
  /** Arrived after their due date, or past it and still not there. */
  lateOnly: Schema.optionalKey(Schema.Boolean),
  /** Default false. */
  includeCancelled: Schema.optionalKey(Schema.Boolean),
};

/** Shipped lines against their due dates. */
export const DespatchTimingCounts = Schema.Struct({
  early: Schema.Int,
  onTime: Schema.Int,
  late: Schema.Int,
  notDelivered: Schema.Int,
  /**
   * The deliveries On-time shipping counts for the same dates (up to today), customer, order and
   * items: each order line or call-off once, and not before it is due. Null for one BOL, or the
   * late ones alone. Not to be shown while `started` is false (`onTimeStarted`), nor with nothing
   * counted but what was carried over (`onTimeRate`).
   */
  share: Schema.optionalKey(
    Schema.NullOr(
      Schema.Struct({
        onTime: Schema.Int,
        counted: Schema.Int,
        started: Schema.optionalKey(Schema.Boolean),
        /** Of `counted`, late since before the first date (`carriedOver` in Summary.ts). */
        carriedOver: Schema.optionalKey(Schema.Int),
      }),
    ),
  ),
});

export const ListDespatchHistoryPayload = Schema.Struct({
  ...despatchHistoryFilters,
  /** `date` (newest first, the default), `note` (by BOL) or `order` (by order and line). */
  sort: Schema.optionalKey(Schema.Literals(["date", "note", "order"])),
  ...Paging,
});
export type ListDespatchHistoryPayload = typeof ListDespatchHistoryPayload.Type;

export const RescheduleTarget = Schema.Struct({
  salesOrderLineId: RowId,
  /** Omit (or null) to move the order line's own due date. */
  callOffId: Schema.optionalKey(Schema.NullOr(RowId)),
});

/**
 * An order line's job moves with it when it can, as when the line is amended; each move is recorded
 * on the line.
 */
export const RescheduleDeliveriesPayload = Schema.Struct({
  targets: Schema.Array(RescheduleTarget).check(Schema.isMinLength(1)),
  dueOn: IsoDate,
  /**
   * Unless the customer asked or the old date was a mistake, the date first promised is kept for
   * on-time shipping (docs/sales.md, "Moved dates"). Required of staff without `orders.edit`.
   */
  reason: Schema.optionalKey(OrderDateReason),
  note: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(1000))),
  customerTold: Schema.optionalKey(Schema.Boolean),
});
export type RescheduleDeliveriesPayload = typeof RescheduleDeliveriesPayload.Type;

export const OrderNote = Schema.Struct({
  id: RowId,
  orderNo: RowId,
  note: Schema.String,
  createdBy: Schema.NullOr(Schema.String),
  createdAt: Schema.Date,
});

/** Draft despatch notes (OrderlineBOX PCKt027 / PCKt028). */

/** 1 on, apart from BOLs. */
export const DraftNo = RowId;

export const DraftDespatchStatus = Schema.Literals(["open", "confirmed", "cancelled"]);
export type DraftDespatchStatus = typeof DraftDespatchStatus.Type;

export const DraftDespatchLineInput = Schema.Struct({
  salesOrderLineId: RowId,
  quantity: Positive.check(atMost("quantity")),
  /**
   * Close the order line on confirming even if less than outstanding ships. False when the shipper
   * said the rest will follow; left out, confirming asks.
   */
  completeLine: Schema.optionalKey(Schema.Boolean),
  /** As on `createDespatch`, like the fields below. */
  callOffId: Schema.optionalKey(Schema.NullOr(RowId)),
  palletCount: PalletCountInput,
  palletGroups: Schema.optionalKey(Schema.Array(TypedPalletGroup)),
  dropShip: Schema.optionalKey(Schema.Boolean),
  /** Saved straight away. */
  customerPo: Schema.optionalKey(Schema.String),
});
export type DraftDespatchLineInput = typeof DraftDespatchLineInput.Type;

/**
 * For the warehouse to pick and load: takes no stock and raises no invoice. Each order line (or
 * call-off instalment) is on one open draft at most.
 */
export const CreateDraftDespatchPayload = Schema.Struct({
  customerCode: AccountCode,
  deliveryAddressId: Schema.optionalKey(RowId),
  moveOrdersToAddress: Schema.optionalKey(Schema.Boolean),
  ...consignmentFields,
  /** The BOL joins it when the draft is confirmed. */
  tripNo: Schema.optionalKey(RowId),
  driverNote: Schema.optionalKey(DriverNoteInput),
  lines: Schema.Array(DraftDespatchLineInput).check(Schema.isMinLength(1)),
});
export type CreateDraftDespatchPayload = typeof CreateDraftDespatchPayload.Type;

/** `locationCode` is "" when nobody said. */
export const DraftPick = Schema.Struct({
  palletId: RowId,
  quantity: Schema.Number,
  locationCode: Schema.String,
});
export type DraftPick = typeof DraftPick.Type;

/** A pallet an order line can ship from. */
export const LinePallet = Schema.Struct({
  palletId: RowId,
  quantity: Schema.Number,
  locationCode: Schema.String,
  /** The line's own; null for free stock. */
  worksOrderNo: Schema.NullOr(RowId),
  /** By location (Setup's order), then pallet number. */
  walk: Schema.Int,
  /** The other open draft whose printed pick list names it. */
  onDraftNo: Schema.NullOr(DraftNo),
});
export type LinePallet = typeof LinePallet.Type;

/** In the order stock is taken when nobody says which were loaded. */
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
 * `pallets` in their order. `taken` is what other lines take of them. Comes to less when the
 * pallets hold less.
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
  woNo: Schema.NullOr(RowId),
  customerPo: Schema.String,
  partNo: Schema.String,
  /** Shown on the screens, never on the printed BOL. */
  flagIds: Schema.optionalKey(FlagIds),
  customerRef: Schema.String,
  /** "" when it has none. */
  deliveryRef: Schema.String,
  description: Schema.String,
  dueOn: IsoDate,
  callOffId: Schema.NullOr(RowId),
  callOffSeq: Schema.NullOr(Schema.Int),
  callOffReference: Schema.NullOr(Schema.String),
  /** No call-off instalment calls it off. */
  unscheduled: Schema.Boolean,
  quantity: Schema.Number,
  palletCount: Schema.NullOr(Schema.Int),
  palletGroups: Schema.Array(PalletGroup),
  completeLine: Schema.Boolean,
  /** The shipper said the rest of a line shipping short will follow. */
  restFollows: Schema.optionalKey(Schema.Boolean),
  dropShip: Schema.Boolean,
  dropShipSupply: Schema.optionalKey(Schema.NullOr(DropShipSupply)),
  /** Billed ahead and not shipped: closed short, it is credited. */
  billedAheadQty: Schema.Number,
  /** What the order line still owes now. */
  outstanding: Schema.Number,
  /**
   * On the line's job pallets and free pallets of the part now, less what the lines above it on an
   * open draft take.
   */
  inStock: Schema.Number,
  /**
   * In walking order (by location, then pallet number): the ones its pick list was printed with,
   * else the line's job pallets, then the oldest free ones. None once the draft is closed, or for
   * goods the supplier ships direct.
   */
  picks: Schema.Array(DraftPick),
  piecesPerPallet: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  restJobNo: Schema.optionalKey(Schema.NullOr(RowId)),
  restPoNo: Schema.optionalKey(Schema.NullOr(RowId)),
  /** Call-offs, so the line can't be closed on this one. */
  moreToDeliver: Schema.optionalKey(Schema.Boolean),
  /** The order line has been shipped, closed or cancelled since. */
  closed: Schema.Boolean,
});
export type DraftDespatchLine = typeof DraftDespatchLine.Type;

export const DraftDespatchSummary = Schema.Struct({
  draftNo: DraftNo,
  status: DraftDespatchStatus,
  customerCode: Schema.String,
  customerName: Schema.String,
  deliveryAddressId: Schema.NullOr(RowId),
  /** "" for the account's own address. */
  deliverTo: Schema.String,
  despatchDate: IsoDate,
  totalQuantity: Schema.Number,
  lineCount: Schema.Int,
  palletCount: Schema.NullOr(Schema.Int),
  tripNo: Schema.NullOr(RowId),
  despatchNo: Schema.NullOr(DespatchNo),
  createdBy: Schema.NullOr(Schema.String),
  createdAt: Schema.Date,
  /** Null if never. */
  printedAt: Schema.NullOr(Schema.Date),
  printedBy: Schema.NullOr(Schema.String),
});
export type DraftDespatchSummary = typeof DraftDespatchSummary.Type;

/** As on `DespatchDetail`, without `contacts.view` the addresses are names only. */
export const DraftDespatch = Schema.Struct({
  ...DraftDespatchSummary.fields,
  moveOrdersToAddress: Schema.Boolean,
  narrative: Schema.String,
  haulier: Schema.String,
  blind: Schema.Boolean,
  /** As keyed on the draft; the rest are the customer's when confirmed. */
  deliveryTerms: Schema.Struct(DeliveryTermsInput),
  carrierDetails: Schema.Struct(CarrierDetailsInput),
  grossWeight: Schema.NullOr(Schema.Number),
  netWeight: Schema.NullOr(Schema.Number),
  volume: Schema.NullOr(Schema.Number),
  palletGroups: Schema.Array(PalletGroup),
  driverNote: Schema.String,
  /** The window keyed on the draft, else the board's, else the customer's. */
  deliveryWindow: DeliveryWindow,
  appointment: Schema.NullOr(DeliveryAppointment),
  /** What confirming it asks for (`shippingRulesFor`). */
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
  status: Schema.optionalKey(DraftDespatchStatus),
  customerCode: Schema.optionalKey(AccountCode),
  ...Paging,
});
export type ListDraftDespatchesPayload = typeof ListDraftDespatchesPayload.Type;

/**
 * Makes the despatch and invoice with every check `createDespatch` makes. Lines given replace the
 * draft's quantities and pallets; a draft line left out does not ship.
 */
export const ConfirmDraftDespatchPayload = Schema.Struct({
  draftNo: DraftNo,
  despatchDate: Schema.optionalKey(IsoDate),
  despatchNo: Schema.optionalKey(PositiveInt),
  lines: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        salesOrderLineId: RowId,
        quantity: Positive.check(atMost("quantity")),
        palletCount: PalletCountInput,
        /** Omit for the ones on the pick list. */
        pallets: Schema.optionalKey(Schema.Array(DespatchPalletInput).check(Schema.isMinLength(1))),
        completeLine: Schema.optionalKey(Schema.Boolean),
        customerPo: Schema.optionalKey(Schema.String),
      }),
    ).check(Schema.isMinLength(1)),
  ),
  grossWeight: Schema.optionalKey(ShipmentMeasure),
  netWeight: Schema.optionalKey(ShipmentMeasure),
  palletCount: PalletCountInput,
  ...ShippingAnswers,
  idempotencyKey: Schema.optionalKey(Schema.NonEmptyString),
});
export type ConfirmDraftDespatchPayload = typeof ConfirmDraftDespatchPayload.Type;

/**
 * What whoever ships needs to know of the customer. Not its account: a shipper may not open the
 * customer (`sales.view`).
 */
export class ShippingCustomer extends Schema.Class<ShippingCustomer>("ShippingCustomer")({
  code: CustomerCode,
  name: Schema.String,
  creditStatus: CreditStatus,
  /** Its invoices can't be issued without one. */
  poRequired: Schema.Boolean,
  /** Its receiving hours, the dock to use: printed on every BOL. */
  deliveryInstructions: Schema.String,
  ...DeliveryTerms.fields,
  ...CarrierDefaults.fields,
  ...ShippingRules.fields,
  deliveryAddresses: Schema.Array(DeliveryAddress),
}) {}

/** The invoice of a shipment not made yet. */
export const DespatchInvoicePreview = Schema.Struct({
  /**
   * Before tax: goods, pallets, freight and the order's charges, less what was billed ahead. Null
   * when the lines can't ship as entered, there is nothing to bill, or the user may not see prices.
   */
  goodsTotal: Schema.NullOr(Schema.Number),
  /** The pallets' part of it. */
  palletTotal: Schema.Number,
  /** The rate is null in Canadian dollars. */
  currencyCode: Schema.String,
  exchangeRate: Schema.NullOr(Schema.Number),
});
export type DespatchInvoicePreview = typeof DespatchInvoicePreview.Type;

/** What `createDespatch` refuses, as confirming a draft does. */
const shipErrors = Schema.Union([
  NeedsConfirming,
  NotFound,
  InvalidState,
  ValidationFailed,
  InsufficientStock,
  OverShipment,
]);

export class DespatchRpcs extends RpcGroup.make(
  Rpc.make("listDespatchableLines", {
    payload: ListDespatchableLinesPayload,
    success: Schema.Array(DespatchableLine),
  }),
  Rpc.make("pageDespatchableLines", {
    payload: { ...ListDespatchableLinesPayload.fields, ...PageRequest },
    success: ListPage(DespatchableLine),
  }),
  Rpc.make("createDespatch", {
    payload: CreateDespatchPayload,
    success: DespatchDetail,
    error: shipErrors,
  }),
  /** For Create BOL, and confirming a draft. */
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
    /**
     * While its invoice is pending. Omit `freight` to work it out again from the freight settings;
     * null removes it.
     */
    payload: {
      despatchNo: RowId,
      ...Opened,
      freight: Schema.optionalKey(Schema.NullOr(FreightLineInput)),
      freightReason: FreightReasonInput,
    },
    success: DespatchDetail,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * It needs no return and no credit, and why; `note: null` opens it again. One a return or credit
   * note already deals with is refused.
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
   * The customer's rep, whoever entered the order and its watchers are told, so someone tells the
   * customer (`emailPickupReady`): RL One never emails the customer by itself.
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
   * Kept on paper (or not after all), so they stop counting as missing. One with a proof uploaded
   * is left as it is. `changed`: those it marked.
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
   * On their order-status page. Our driver's own receipt is refused: they already get a copy of
   * that.
   */
  Rpc.make("setProofForCustomer", {
    payload: { despatchNo: DespatchNo, customerMaySee: Schema.Boolean },
    success: ProofOfDelivery,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Sends the customer's copy now (the signature, never the photo), for a delivery confirmed in
   * driver mode to a customer switched on. Every attempt is kept: `email` says why nothing went
   * out.
   */
  Rpc.make("emailProofOfDelivery", {
    payload: { despatchNo: DespatchNo },
    success: Schema.Struct({
      despatch: DespatchDetail,
      email: ProofEmail,
    }),
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** Of a record that was changed (`PastDelivery.hasReceipt`). */
  Rpc.make("getPastReceipt", {
    payload: { despatchNo: DespatchNo, pastDeliveryId: RowId },
    success: ProofOfDeliveryFile,
    error: NotFound,
  }),
  /**
   * `forCustomer`: the proof as the customer may be sent it. A scan is the same; our driver's
   * receipt becomes the customer's copy (the signature alone), `NotFound` when the phone drew none.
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
  /** Of the lines `listDespatchHistory` finds. */
  Rpc.make("despatchTimingCounts", {
    payload: despatchHistoryFilters,
    success: DespatchTimingCounts,
  }),
  Rpc.make("pageDespatchHistory", {
    payload: { ...ListDespatchHistoryPayload.fields, ...PageRequest },
    success: ListPage(DespatchHistoryLine),
  }),
  Rpc.make("rescheduleDeliveries", {
    payload: RescheduleDeliveriesPayload,
    /** How many rows. */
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
  /** For whoever says which were loaded. */
  Rpc.make("listLinePallets", {
    payload: {
      salesOrderLineIds: Schema.Array(RowId).check(Schema.isMinLength(1), Schema.isMaxLength(500)),
      /** Its own pick list is not another's. */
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
    error: shipErrors,
  }),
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
