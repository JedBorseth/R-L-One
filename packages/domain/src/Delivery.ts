import * as Schema from "effect/Schema";
import { atMost, dateText, IsoDate, NonNegative, PositiveInt, RowId } from "./Common.ts";
import { GeoPoint } from "./Geo.ts";

/**
 * Set on the customer and copied onto each despatch, where it can be changed (docs/transport.md).
 * Most goes on RL Packaging's own truck, so `own_truck` is the default.
 */
export const DeliveryMethod = Schema.Literals(["own_truck", "carrier", "pickup"]);
export type DeliveryMethod = typeof DeliveryMethod.Type;

export const DELIVERY_METHOD_LABELS: Record<DeliveryMethod, string> = {
  own_truck: "Our truck",
  carrier: "Carrier",
  pickup: "Customer pickup",
};

/** Who pays the freight, as the BOL prints it. */
export const FreightTerms = Schema.Literals(["prepaid", "collect", "third_party"]);
export type FreightTerms = typeof FreightTerms.Type;

export const FREIGHT_TERMS_LABELS: Record<FreightTerms, string> = {
  prepaid: "Prepaid",
  collect: "Collect",
  third_party: "Third party",
};

const TIME_RANGE = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/;

const minutes = (hours: string, mins: string) => Number(hours) * 60 + Number(mins);

/**
 * When the customer takes deliveries: `any`, `am` (before noon), `pm` (noon to 5 pm) or a 24-hour
 * range ("07:00-11:30").
 */
export const DeliveryWindow = Schema.String.check(
  Schema.makeFilter((value: string) => {
    if (value === "any" || value === "am" || value === "pm") return true;
    const match = TIME_RANGE.exec(value);
    if (!match) return 'Use "any", "am", "pm" or a time range such as 07:00-11:30';
    return minutes(match[3]!, match[4]!) > minutes(match[1]!, match[2]!)
      ? true
      : "The window must end after it starts";
  }),
);
export type DeliveryWindow = typeof DeliveryWindow.Type;

/** Minutes after midnight; null for any time. */
export const deliveryWindowRange = (window: string): readonly [number, number] | null => {
  if (window === "am") return [0, 12 * 60];
  if (window === "pm") return [12 * 60, 17 * 60];
  const match = TIME_RANGE.exec(window);
  if (!match) return null;
  return [minutes(match[1]!, match[2]!), minutes(match[3]!, match[4]!)];
};

export const deliveryWindowLabel = (window: string): string => {
  if (window === "am") return "Morning";
  if (window === "pm") return "Afternoon";
  if (TIME_RANGE.test(window)) return window.replace("-", "–");
  return "Any time";
};

/** What a customer has and a despatch carries. */
export const DeliveryTerms = Schema.Struct({
  deliveryMethod: DeliveryMethod,
  deliveryWindow: DeliveryWindow,
  freightTerms: FreightTerms,
  callAhead: Schema.Boolean,
  /** Who to call and when ("Call the dock 30 min out"); may hold a phone number. */
  callAheadNote: Schema.String,
});
export type DeliveryTerms = typeof DeliveryTerms.Type;

/** To set some of them. */
export const DeliveryTermsInput = {
  deliveryMethod: Schema.optionalKey(DeliveryMethod),
  deliveryWindow: Schema.optionalKey(DeliveryWindow),
  freightTerms: Schema.optionalKey(FreightTerms),
  callAhead: Schema.optionalKey(Schema.Boolean),
  callAheadNote: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
};

/**
 * What a carrier's BOL asks for beside the terms (docs/transport.md, "Carrier BOLs"). "" or null
 * prints nothing.
 */
export const CarrierDetails = Schema.Struct({
  /** The carrier's own tracking number. */
  proNumber: Schema.String,
  /** Who the carrier bills when not the shipper or the consignee, as it prints. */
  freightBillTo: Schema.String,
  /** "70". */
  freightClass: Schema.String,
  /** In dollars. */
  declaredValue: Schema.NullOr(Schema.Number),
});
export type CarrierDetails = typeof CarrierDetails.Type;

/** To set some of them. */
export const CarrierDetailsInput = {
  proNumber: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(50))),
  freightBillTo: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
  freightClass: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(50))),
  declaredValue: Schema.optionalKey(
    Schema.NullOr(
      Schema.Number.check(Schema.isGreaterThanOrEqualTo(0), Schema.isLessThanOrEqualTo(9_999_999)),
    ),
  ),
};

/**
 * How a customer's or a ship-to's goods usually go by carrier: copied onto each new carrier BOL
 * (docs/transport.md, "Carrier BOLs"). A blank on a ship-to takes the customer's.
 */
export const CarrierDefaults = Schema.Struct({
  /** As the BOL names it. */
  carrierName: Schema.String,
  /** With their account number, as it prints. */
  freightBillTo: Schema.String,
  freightClass: Schema.String,
});
export type CarrierDefaults = typeof CarrierDefaults.Type;

/**
 * The carrier an order's last BOL to the same address went by: its next one starts with it, not the
 * customer's usual one.
 */
export const LastCarrier = Schema.Struct({
  ...CarrierDefaults.fields,
  freightTerms: FreightTerms,
});

/** To set some of them. */
export const CarrierDefaultsInput = {
  carrierName: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
  freightBillTo: CarrierDetailsInput.freightBillTo,
  freightClass: CarrierDetailsInput.freightClass,
};

/** The ship-to's own, else the customer's. */
export const carrierDefaultsFor = (
  customer: CarrierDefaults | null,
  address: CarrierDefaults | null,
): CarrierDefaults => {
  const pick = (key: keyof CarrierDefaults) =>
    (address?.[key].trim() ?? "") || (customer?.[key].trim() ?? "");
  return {
    carrierName: pick("carrierName"),
    freightBillTo: pick("freightBillTo"),
    freightClass: pick("freightClass"),
  };
};

/**
 * What has to happen before the goods leave, and what the driver should know, kept on the customer
 * and on a ship-to (docs/transport.md, "Before it ships").
 */
export const ShippingRules = Schema.Struct({
  /** Create BOL asks whether the customer was told. */
  notifyBeforeShipping: Schema.Boolean,
  /** Create BOL asks whether the invoice was sent (to clear customs, say). */
  invoiceBeforeShipping: Schema.Boolean,
  /**
   * For the driver alone: never on the BOL, which the receiver keeps, nor the invoice. May hold a
   * phone number.
   */
  driverNote: Schema.String,
});
export type ShippingRules = typeof ShippingRules.Type;

export const DriverNoteInput = Schema.String.check(Schema.isMaxLength(500));

/** To set some of them. */
export const ShippingRulesInput = {
  notifyBeforeShipping: Schema.optionalKey(Schema.Boolean),
  invoiceBeforeShipping: Schema.optionalKey(Schema.Boolean),
  driverNote: Schema.optionalKey(DriverNoteInput),
};

/** Asked for by the customer or the ship-to; the ship-to's note wins. */
export const shippingRulesFor = (
  customer: ShippingRules | null,
  address: ShippingRules | null,
): ShippingRules => ({
  notifyBeforeShipping:
    (customer?.notifyBeforeShipping ?? false) || (address?.notifyBeforeShipping ?? false),
  invoiceBeforeShipping:
    (customer?.invoiceBeforeShipping ?? false) || (address?.invoiceBeforeShipping ?? false),
  driverNote: (address?.driverNote.trim() ?? "") || (customer?.driverNote.trim() ?? ""),
});

/** What whoever ships says was done first. */
export const ShippingAnswers = {
  customerNotified: Schema.optionalKey(Schema.Boolean),
  invoiceSentFirst: Schema.optionalKey(Schema.Boolean),
  /**
   * The supplier has the order of goods it ships direct, though its PO is not marked as sent.
   * Without it such a shipment is refused.
   */
  supplierHasOrder: Schema.optionalKey(Schema.Boolean),
};

/** In words; null when nothing stops it. */
export const shippingStop = (
  rules: Pick<ShippingRules, "notifyBeforeShipping" | "invoiceBeforeShipping">,
  answers: { readonly customerNotified?: boolean; readonly invoiceSentFirst?: boolean },
): string | null =>
  rules.notifyBeforeShipping && answers.customerNotified !== true
    ? "Tell the customer before this ships, then tick “Customer told”"
    : rules.invoiceBeforeShipping && answers.invoiceSentFirst !== true
      ? "Send the customer the invoice before this ships, then tick “Invoice sent”"
      : null;

/** What the PO a supplier delivers straight to the customer says of an order line. */
export const DropShipSupply = Schema.Struct({
  poNo: RowId,
  supplierName: Schema.String,
  /** As far as RL One knows. */
  notSent: Schema.Boolean,
  /**
   * Delivered and not yet shipped on a BOL, once the PO is closed: the most that can ship direct.
   * Null while more may come, or when nobody booked a receipt.
   */
  delivered: Schema.NullOr(Schema.Number),
});
export type DropShipSupply = typeof DropShipSupply.Type;

export const supplierNotSentText = (supply: Pick<DropShipSupply, "poNo" | "supplierName">) =>
  `PO ${supply.poNo} has not been sent to ${supply.supplierName}, so nobody has asked them to ship`;

/** Then we have no freight to bill. */
export const othersPayFreight = (terms: FreightTerms) =>
  terms === "collect" || terms === "third_party";

export const othersPayFreightText = (terms: FreightTerms) =>
  `Freight terms are ${FREIGHT_TERMS_LABELS[terms]}: ${
    terms === "collect" ? "the customer" : "a third party"
  } pays the carrier, so freight on our invoice charges for it twice`;

/** Why freight is billed on it all the same. */
export const FreightReasonInput = Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500)));

/** "before 10, tail lift", for whoever ships or drives it. */
export const OrderInstructions = Schema.Struct({
  orderNo: Schema.Int,
  text: Schema.String,
});
export type OrderInstructions = typeof OrderInstructions.Type;

/** How a delivery someone was there for went. */
export const SignedOutcome = Schema.Literals(["delivered", "short", "damaged", "refused"]);
export type SignedOutcome = typeof SignedOutcome.Type;

/**
 * As the driver records it at the door. Nobody signs for one not delivered: the goods come back and
 * the BOL waits for another trip (docs/transport.md, "Not delivered").
 */
export const DeliveryOutcome = Schema.Literals([...SignedOutcome.literals, "not_delivered"]);
export type DeliveryOutcome = typeof DeliveryOutcome.Type;

export const DELIVERY_OUTCOME_LABELS: Record<DeliveryOutcome, string> = {
  delivered: "All good",
  short: "Short",
  damaged: "Damaged",
  refused: "Refused",
  not_delivered: "Not delivered",
};

/** Offered to fill in; any other can be typed. */
export const NOT_DELIVERED_REASONS = [
  "Customer closed",
  "Nobody to receive it",
  "Couldn't unload there",
  "Wrong address",
  "Ran out of time",
  "Truck broke down",
] as const;

/** After this the office changes a delivery, from the BOL. */
export const DRIVER_CHANGE_MINUTES = 30;

export const RECEIVER_NAME_MAX = 100;
export const RECEIPT_NOTE_MAX = 500;

/** What arrived of a BOL line that came up short; 0 for none of it. */
export const ShortLine = Schema.Struct({
  despatchLineId: RowId,
  delivered: NonNegative.check(atMost("quantity")),
});
export type ShortLine = typeof ShortLine.Type;

/** Empty pallets the customer handed back (docs/empty-pallets.md). */
export const CollectedPallets = Schema.Struct({
  code: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(50)),
  quantity: PositiveInt.check(Schema.isLessThanOrEqualTo(999)),
});
export type CollectedPallets = typeof CollectedPallets.Type;

/** What can be counted at the door. */
export const DeliveryCounts = {
  /** Only with the outcome `short`. */
  shortLines: Schema.optionalKey(Schema.Array(ShortLine).check(Schema.isMaxLength(500))),
  /** One entry a size. They go into empty pallet stock. */
  emptyPallets: Schema.optionalKey(Schema.Array(CollectedPallets).check(Schema.isMaxLength(50))),
};

/**
 * As the driver recorded it (docs/transport.md). The signature and photo go into the despatch's
 * proof of delivery. `tripNo` is null for one on no trip of ours.
 */
export const StopDelivery = Schema.Struct({
  tripNo: Schema.NullOr(Schema.Int),
  outcome: DeliveryOutcome,
  /** "" when not delivered, and may be "" when refused (`receiverNeeded`). */
  receiverName: Schema.String,
  /** What was wrong, where it was left, or why it was not delivered. */
  note: Schema.String,
  /** Where the phone was when it was signed; null without a fix. */
  location: Schema.NullOr(GeoPoint),
  /** When it was signed, or given up. */
  capturedAt: Schema.Date,
  /** When it reached RL One: later than `capturedAt` without signal. */
  recordedAt: Schema.Date,
  recordedBy: Schema.NullOr(Schema.String),
  /** So the driver who sent it in can be offered a change. */
  recordedById: Schema.NullOr(Schema.String),
  /** Missing when nothing was counted. */
  ...DeliveryCounts,
});
export type StopDelivery = typeof StopDelivery.Type;

/**
 * An attempt that was not delivered, or a record as it was before it was changed (`replacedAt`
 * set).
 */
export const PastDelivery = Schema.Struct({
  ...StopDelivery.fields,
  id: RowId,
  /** Null for an attempt that stands. */
  replacedAt: Schema.NullOr(Schema.Date),
  replacedBy: Schema.NullOr(Schema.String),
  replacedReason: Schema.String,
  /** Its signed receipt was kept (`getPastReceipt`), as another took its place. */
  hasReceipt: Schema.Boolean,
});
export type PastDelivery = typeof PastDelivery.Type;

/**
 * The last attempt not delivered, while no delivery stands; null when it was delivered since, or
 * never came back.
 */
export const cameBack = (d: {
  readonly delivery: StopDelivery | null;
  readonly pastDeliveries: ReadonlyArray<PastDelivery>;
}): PastDelivery | null =>
  d.delivery === null
    ? (d.pastDeliveries.findLast((p) => p.replacedAt === null && p.outcome === "not_delivered") ??
      null)
    : null;

/**
 * `return`: goods came back (and were credited, or needed no credit). `invoice`: it was lowered to
 * what arrived.
 */
export const ProblemHandled = Schema.Literals(["return", "credit", "invoice", "no_action"]);

/**
 * A delivery short, damaged or refused, or a carrier or pickup load not delivered
 * (docs/transport.md, "Deliveries with a problem"). Open until a credit note, a lower quantity on
 * its invoice, or a return that is credited or needs no credit deals with it, or someone says
 * nothing more is needed. A load that came back on our own truck is not one: it waits for another
 * trip, and only its invoice and order say so (`InvoiceSummary.deliveryProblem`,
 * `SalesOrder.undelivered`).
 */
export const DeliveryProblem = Schema.Struct({
  outcome: DeliveryOutcome,
  note: Schema.String,
  capturedAt: Schema.Date,
  /** Null while open. */
  handled: Schema.NullOr(ProblemHandled),
  /** Returns still to credit, which keep it open (`CustomerReturn.noCredit`). */
  returnsToCredit: Schema.Array(RowId),
  /**
   * Refused or never delivered, and something was credited, yet its invoice still bills part of it,
   * such as its pallets: it stays open for the rest.
   */
  stillBilled: Schema.Boolean,
  /** With `no_action`: why nothing more is needed. */
  resolution: Schema.NullOr(
    Schema.Struct({
      note: Schema.String,
      by: Schema.NullOr(Schema.String),
      at: Schema.Date,
    }),
  ),
});
export type DeliveryProblem = typeof DeliveryProblem.Type;

/** A load that was refused was received by nobody. */
export const receiverNeeded = (outcome: DeliveryOutcome): boolean =>
  outcome !== "refused" && outcome !== "not_delivered";

/** In the middle of a sentence. */
const PROBLEM_WORDS: Record<DeliveryOutcome, string> = {
  delivered: "delivered",
  short: "delivered short",
  damaged: "delivered damaged",
  refused: "refused at the door",
  not_delivered: "not delivered",
};

/**
 * What the invoice says while its delivery problem is open, or while a load that came back on our
 * own truck waits to go again; null for neither.
 */
export const invoiceDeliveryWarning = (invoice: {
  readonly deliveryProblem: {
    readonly despatchNo: number;
    readonly outcome: DeliveryOutcome;
    readonly note: string;
    readonly goesAgain?: boolean;
  } | null;
}): string | null => {
  const p = invoice.deliveryProblem;
  return p === null
    ? null
    : `BOL ${p.despatchNo} was ${PROBLEM_WORDS[p.outcome]}${p.goesAgain ? " and waits for another trip" : ""}${p.note === "" ? "" : `: ${p.note}`}`;
};

/** What goods not known to have reached the customer wait for. */
const WAITS_FOR = [
  "supplier_not_sent",
  "supplier_waiting",
  "supplier_part",
  "supplier_unrecorded",
  "supplier_cancelled",
  "trip_planned",
  "trip_out",
  "trip_unrecorded",
  "no_trip",
  "pickup",
  "carrier",
] as const;

/**
 * Why the goods a pending invoice bills are not known to have arrived, when nothing went wrong as
 * far as anyone said. `supplier_part`: some received, the PO still open. `supplier_unrecorded`: the
 * PO was closed with no receipt. `trip_unrecorded`: the trip is done with no word of it. `no_trip`:
 * it goes on our truck and is on none.
 */
export const NotDeliveredYet = Schema.Struct({
  kind: Schema.Literals(WAITS_FOR),
  despatchNo: RowId,
  poNo: Schema.NullOr(RowId),
  tripNo: Schema.NullOr(RowId),
  /** With `supplier_part`: how much of each line has arrived. */
  arrived: Schema.Array(ShortLine),
});
export type NotDeliveredYet = typeof NotDeliveredYet.Type;

/** Likelier to be billed wrong than late. */
export const waitsOnSupplier = (n: Pick<NotDeliveredYet, "kind">) => n.kind.startsWith("supplier");

/** `many`: said once of several invoices, so with no numbers of its own. */
export const notDeliveredText = (
  n: Pick<NotDeliveredYet, "kind" | "poNo" | "tripNo">,
  many = false,
): string => {
  const po = many || n.poNo === null ? "its PO" : `PO ${n.poNo}`;
  const trip = many || n.tripNo === null ? "its trip" : `RT-${n.tripNo}`;
  switch (n.kind) {
    case "supplier_not_sent":
      return `Not delivered yet: the supplier ships it direct, and ${po} has not been sent to them`;
    case "supplier_waiting":
      return `Not delivered yet: the supplier ships it direct, and nothing is received on ${po}`;
    case "supplier_part":
      return `Only part delivered so far: ${po} is still open with less received than shipped`;
    case "supplier_unrecorded":
      return `Nobody recorded what the supplier delivered: ${po} was closed with nothing received`;
    case "supplier_cancelled":
      return "Its supplier PO was cancelled: check that the customer got the goods";
    case "trip_planned":
      return `Not delivered yet: ${trip} has not left`;
    case "trip_out":
      return `Not delivered yet: ${trip} is still out`;
    case "trip_unrecorded":
      return `Nobody recorded its delivery, though ${trip} is done`;
    case "no_trip":
      return "Not delivered yet as far as anyone recorded: it goes on our truck and is on no trip";
    case "pickup":
      return "Not collected yet";
    case "carrier":
      return "No delivery or signed BOL recorded yet: a carrier took it";
  }
};

/**
 * Why a shipped order line counts as late or not delivered (docs/sales.md, "On time"). `signed`:
 * counted as arrived that day. `shipped`: after it was due, by a carrier that never says when it
 * arrives. The reasons of `NotDeliveredYet`: still to arrive.
 */
export const NotOnTimeWhy = Schema.Struct({
  kind: Schema.Literals([
    "arrived",
    "signed",
    "shipped",
    "refused",
    "returned",
    "cancelled",
    ...WAITS_FOR,
  ]),
  despatchNo: RowId,
  /** Written down when it was refused or came back; null for one that did neither. */
  note: Schema.NullOr(Schema.String),
  /** The day it arrived, else its trip's, else its ship date. */
  on: IsoDate,
  /** The trip it is on now, not one it came back from. */
  tripNo: Schema.NullOr(RowId),
  poNo: Schema.NullOr(RowId),
});
export type NotOnTimeWhy = typeof NotOnTimeWhy.Type;

/** "Came back: Customer closed. Going again 01/04/27 on RT-103". */
export const notOnTimeText = (why: NotOnTimeWhy): string => {
  const on = dateText(why.on);
  const trip = `RT-${why.tripNo}`;
  const po = `PO ${why.poNo}`;
  const note = why.note?.trim().replace(/\.$/, "") ?? "";
  const noted = (what: string) => (note === "" ? what : `${what}: ${note}`);
  const cameBack = why.note !== null;
  const waits = (): string => {
    switch (why.kind) {
      case "trip_planned":
        return cameBack ? `Going again ${on} on ${trip}` : `On ${trip} for ${on}, not left yet`;
      case "trip_out":
        return cameBack ? `Out again on ${trip}` : `Out on ${trip}`;
      case "trip_unrecorded":
        return `${trip} is done, but nobody recorded its delivery`;
      case "no_trip":
        return cameBack ? "Waiting for another trip" : "On no trip yet";
      // One of these that came back has no trip to go again on.
      case "pickup":
        return cameBack ? "" : "Not collected yet";
      case "carrier":
        return cameBack ? "" : `Goes by carrier on ${on}`;
      case "supplier_not_sent":
        return cameBack ? "" : `${po} is not sent to the supplier`;
      case "supplier_waiting":
        return cameBack ? "" : `Nothing received on ${why.poNo === null ? "its PO" : po}`;
      case "supplier_part":
        return cameBack ? "" : `Only part received on ${po}`;
      case "supplier_unrecorded":
        return cameBack ? "" : `${po} was closed with nothing received`;
      case "supplier_cancelled":
        return cameBack ? "" : "Its supplier PO was cancelled";
      default:
        return "";
    }
  };
  switch (why.kind) {
    case "arrived":
      return `Arrived ${on}`;
    case "signed":
      return `Signed for, counted as ${on}`;
    case "shipped":
      return "Shipped after it was due";
    case "refused":
      return noted("Refused");
    case "returned":
      return `${noted("Came back")}. Returned`;
    case "cancelled":
      return "BOL cancelled";
    default:
      return [cameBack ? noted("Came back") : "", waits()].filter((part) => part !== "").join(". ");
  }
};
