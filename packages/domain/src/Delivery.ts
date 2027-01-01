import * as Schema from "effect/Schema";
import { atMost, dateText, IsoDate, NonNegative, PositiveInt, RowId } from "./Common.ts";
import { GeoPoint } from "./Geo.ts";

/**
 * How goods reach the customer, set on the customer and copied onto each despatch, where it
 * can be changed. Most deliveries go on RL Packaging's own truck (the owner's answer: about
 * 60% own truck, 30% carrier, 10% customer pickup), so `own_truck` is the default.
 * docs/transport.md describes transport as a whole.
 */
export const DeliveryMethod = Schema.Literals(["own_truck", "carrier", "pickup"]);
export type DeliveryMethod = typeof DeliveryMethod.Type;

export const DELIVERY_METHOD_LABELS: Record<DeliveryMethod, string> = {
  own_truck: "Our truck",
  carrier: "Carrier",
  pickup: "Customer pickup",
};

/** Who pays the freight, printed on the bill of lading. */
export const FreightTerms = Schema.Literals(["prepaid", "collect", "third_party"]);
export type FreightTerms = typeof FreightTerms.Type;

export const FREIGHT_TERMS_LABELS: Record<FreightTerms, string> = {
  prepaid: "Prepaid",
  collect: "Collect",
  third_party: "Third party",
};

const TIME_RANGE = /^([01]\d|2[0-3]):([0-5]\d)-([01]\d|2[0-3]):([0-5]\d)$/;

/** Minutes after midnight of an `HH:MM` pair from `TIME_RANGE`. */
const minutes = (hours: string, mins: string) => Number(hours) * 60 + Number(mins);

/**
 * When the customer takes deliveries: `any`, `am` (before noon), `pm` (noon to 5 pm) or a
 * range `HH:MM-HH:MM` on the 24-hour clock whose end is after its start ("07:00-11:30").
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

/**
 * A delivery window as minutes after midnight, `[from, to]`, or null for any time. The trip
 * planner puts stops whose window ends by noon on the first trips.
 */
export const deliveryWindowRange = (window: string): readonly [number, number] | null => {
  if (window === "am") return [0, 12 * 60];
  if (window === "pm") return [12 * 60, 17 * 60];
  const match = TIME_RANGE.exec(window);
  if (!match) return null;
  return [minutes(match[1]!, match[2]!), minutes(match[3]!, match[4]!)];
};

/** "Any time", "Morning", "Afternoon" or "07:00–11:30". */
export const deliveryWindowLabel = (window: string): string => {
  if (window === "am") return "Morning";
  if (window === "pm") return "Afternoon";
  if (TIME_RANGE.test(window)) return window.replace("-", "–");
  return "Any time";
};

/** The delivery terms a customer has and a despatch carries. */
export const DeliveryTerms = Schema.Struct({
  deliveryMethod: DeliveryMethod,
  deliveryWindow: DeliveryWindow,
  freightTerms: FreightTerms,
  /** Phone the customer before arriving. */
  callAhead: Schema.Boolean,
  /** Who to call and when ("Call the dock 30 min out"); may hold a phone number. */
  callAheadNote: Schema.String,
});
export type DeliveryTerms = typeof DeliveryTerms.Type;

/** The same fields, each optional, to set some of them. */
export const DeliveryTermsInput = {
  deliveryMethod: Schema.optionalKey(DeliveryMethod),
  deliveryWindow: Schema.optionalKey(DeliveryWindow),
  freightTerms: Schema.optionalKey(FreightTerms),
  callAhead: Schema.optionalKey(Schema.Boolean),
  callAheadNote: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
};

/**
 * What a carrier's bill of lading asks for beside the terms (docs/transport.md, "Carrier
 * BOLs"). All optional: "" or null prints nothing.
 */
export const CarrierDetails = Schema.Struct({
  /** The carrier's own tracking number for the shipment. */
  proNumber: Schema.String,
  /** Who the carrier bills when it is not the shipper or the consignee, as it prints. */
  freightBillTo: Schema.String,
  /** The goods' freight class ("70"). */
  freightClass: Schema.String,
  /** What the shipment is declared to be worth, in dollars. */
  declaredValue: Schema.NullOr(Schema.Number),
});
export type CarrierDetails = typeof CarrierDetails.Type;

/** The same fields, each optional, to set some of them. */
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
 * How a customer's or a ship-to's goods usually go when a carrier takes them: copied onto each
 * new BOL that goes by carrier, so nobody types them again (docs/transport.md, "Carrier BOLs").
 * A blank on a ship-to takes the customer's.
 */
export const CarrierDefaults = Schema.Struct({
  /** The carrier it usually goes with, as the BOL names it. */
  carrierName: Schema.String,
  /** Who the carrier bills, with their account number, as it prints. */
  freightBillTo: Schema.String,
  freightClass: Schema.String,
});
export type CarrierDefaults = typeof CarrierDefaults.Type;

/**
 * The carrier an order's last BOL went by, to the same address: its next one starts with it, not
 * the customer's usual one (docs/transport.md, "Carrier BOLs").
 */
export const LastCarrier = Schema.Struct({
  ...CarrierDefaults.fields,
  freightTerms: FreightTerms,
});
export type LastCarrier = typeof LastCarrier.Type;

/** The same fields, each optional, to set some of them. */
export const CarrierDefaultsInput = {
  carrierName: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(200))),
  freightBillTo: CarrierDetailsInput.freightBillTo,
  freightClass: CarrierDetailsInput.freightClass,
};

/** What a new carrier BOL starts with: the ship-to's own, else the customer's. */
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
 * What has to happen before a customer's goods leave, and what their driver should know, kept on
 * the customer and on a ship-to (docs/transport.md, "Before it ships").
 */
export const ShippingRules = Schema.Struct({
  /** Tell the customer before the goods leave: Create BOL asks whether they were told. */
  notifyBeforeShipping: Schema.Boolean,
  /**
   * The customer needs the invoice before the goods leave (to clear them through customs, say):
   * Create BOL asks whether it was sent.
   */
  invoiceBeforeShipping: Schema.Boolean,
  /**
   * For the driver alone: on the trip sheet and in driver mode, never on the BOL, which the
   * receiver keeps, nor on the invoice. May hold a phone number.
   */
  driverNote: Schema.String,
});
export type ShippingRules = typeof ShippingRules.Type;

export const DriverNoteInput = Schema.String.check(Schema.isMaxLength(500));

/** The same fields, each optional, to set some of them. */
export const ShippingRulesInput = {
  notifyBeforeShipping: Schema.optionalKey(Schema.Boolean),
  invoiceBeforeShipping: Schema.optionalKey(Schema.Boolean),
  driverNote: Schema.optionalKey(DriverNoteInput),
};

/** The rules for one shipment: asked for by the customer or the ship-to; the ship-to's note wins. */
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

/** What whoever ships says was done first, for a customer who asks for it. */
export const ShippingAnswers = {
  /** The customer was told the goods are leaving. */
  customerNotified: Schema.optionalKey(Schema.Boolean),
  /** The customer was sent the invoice. */
  invoiceSentFirst: Schema.optionalKey(Schema.Boolean),
  /**
   * The supplier has the order of goods it ships direct, though its PO is not marked as sent.
   * Without it such a shipment is refused.
   */
  supplierHasOrder: Schema.optionalKey(Schema.Boolean),
};

/** What still has to be done before the goods leave, in words; null when nothing does. */
export const shippingStop = (
  rules: Pick<ShippingRules, "notifyBeforeShipping" | "invoiceBeforeShipping">,
  answers: { readonly customerNotified?: boolean; readonly invoiceSentFirst?: boolean },
): string | null =>
  rules.notifyBeforeShipping && answers.customerNotified !== true
    ? "Tell the customer before this ships, then tick “Customer told”"
    : rules.invoiceBeforeShipping && answers.invoiceSentFirst !== true
      ? "Send the customer the invoice before this ships, then tick “Invoice sent”"
      : null;

/**
 * What the PO a supplier delivers straight to the customer says of an order line: whether the
 * supplier was sent it, and what it delivered.
 */
export const DropShipSupply = Schema.Struct({
  poNo: RowId,
  supplierName: Schema.String,
  /** Nobody sent the supplier the PO, as far as RL One knows. */
  notSent: Schema.Boolean,
  /**
   * What the supplier delivered that no BOL has shipped yet, once the PO is closed: the most that
   * can ship direct. Null while more may come, or when nobody booked a receipt.
   */
  delivered: Schema.NullOr(Schema.Number),
});
export type DropShipSupply = typeof DropShipSupply.Type;

/** Why goods can't ship direct yet, their supplier not having the order. */
export const supplierNotSentText = (supply: Pick<DropShipSupply, "poNo" | "supplierName">) =>
  `PO ${supply.poNo} has not been sent to ${supply.supplierName}, so nobody has asked them to ship`;

/** Whether somebody else pays the carrier under these terms, so we have no freight to bill. */
export const othersPayFreight = (terms: FreightTerms) =>
  terms === "collect" || terms === "third_party";

/** Why freight on such a load is probably a mistake. */
export const othersPayFreightText = (terms: FreightTerms) =>
  `Freight terms are ${FREIGHT_TERMS_LABELS[terms]}: ${
    terms === "collect" ? "the customer" : "a third party"
  } pays the carrier, so freight on our invoice charges for it twice`;

/** Why freight is billed on it all the same. */
export const FreightReasonInput = Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500)));

/** An order's special instructions ("before 10, tail lift"), for whoever ships or drives it. */
export const OrderInstructions = Schema.Struct({
  orderNo: Schema.Int,
  text: Schema.String,
});
export type OrderInstructions = typeof OrderInstructions.Type;

/** What a new customer starts with. */
export const DEFAULT_DELIVERY_TERMS: DeliveryTerms = {
  deliveryMethod: "own_truck",
  deliveryWindow: "any",
  freightTerms: "prepaid",
  callAhead: false,
  callAheadNote: "",
};

/**
 * How a delivery someone was there for went: all good, or short, damaged or refused (rl-erp's
 * exceptions).
 */
export const SignedOutcome = Schema.Literals(["delivered", "short", "damaged", "refused"]);
export type SignedOutcome = typeof SignedOutcome.Type;

/**
 * How a delivery went, as the driver records it at the door: a signed outcome, or not delivered
 * at all (closed, nobody to receive it). Nobody signs for one not delivered; the goods come back
 * and the BOL waits for another trip (docs/transport.md, "Not delivered").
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

/** Reasons a load most often comes back, offered to fill in; any other can be typed. */
export const NOT_DELIVERED_REASONS = [
  "Customer closed",
  "Nobody to receive it",
  "Couldn't unload there",
  "Wrong address",
  "Ran out of time",
  "Truck broke down",
] as const;

/**
 * How long after a delivery arrived a driver may still change it themselves, in minutes. After
 * that the office does, from the BOL.
 */
export const DRIVER_CHANGE_MINUTES = 30;

/** The longest receiver's name and note a delivery can have. */
export const RECEIVER_NAME_MAX = 100;
export const RECEIPT_NOTE_MAX = 500;

/** What arrived of a BOL line that came up short: less than was shipped, 0 for none of it. */
export const ShortLine = Schema.Struct({
  despatchLineId: RowId,
  delivered: NonNegative.check(atMost("quantity")),
});
export type ShortLine = typeof ShortLine.Type;

/** Empty pallets of one size the customer handed back at the door (docs/empty-pallets.md). */
export const CollectedPallets = Schema.Struct({
  /** The pallet size's code. */
  code: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(50)),
  quantity: PositiveInt.check(Schema.isLessThanOrEqualTo(999)),
});
export type CollectedPallets = typeof CollectedPallets.Type;

/** What can be counted at the door, on every payload that records or changes a delivery. */
export const DeliveryCounts = {
  /** The lines that came up short; only with the outcome `short`. */
  shortLines: Schema.optionalKey(Schema.Array(ShortLine).check(Schema.isMaxLength(500))),
  /** Empty pallets collected, one entry a size. They go into empty pallet stock. */
  emptyPallets: Schema.optionalKey(Schema.Array(CollectedPallets).check(Schema.isMaxLength(50))),
};

/**
 * A despatch's delivery as the driver recorded it (driver mode, docs/transport.md). The
 * signature and photo go into the despatch's proof of delivery. `tripNo` is null for one that
 * went on no trip of ours.
 */
export const StopDelivery = Schema.Struct({
  tripNo: Schema.NullOr(Schema.Int),
  outcome: DeliveryOutcome,
  /** Who received it; "" when not delivered, and may be "" when refused (`receiverNeeded`). */
  receiverName: Schema.String,
  /** What was wrong, where it was left, or why it was not delivered. */
  note: Schema.String,
  /** Where the phone was when it was signed; null without a fix. */
  location: Schema.NullOr(GeoPoint),
  /** When it was signed (or given up), by the phone's clock. */
  capturedAt: Schema.Date,
  /** When it reached RL One, later than `capturedAt` without signal. */
  recordedAt: Schema.Date,
  /** The member of staff who sent it in. */
  recordedBy: Schema.NullOr(Schema.String),
  /** Their staff account, so the driver who sent it in can be offered a change. */
  recordedById: Schema.NullOr(Schema.String),
  /** What was counted; missing when nothing was. */
  ...DeliveryCounts,
});
export type StopDelivery = typeof StopDelivery.Type;

/**
 * A delivery record kept beside the one that stands: an attempt that was not delivered, or a
 * record as it was before it was changed (`replacedAt` set).
 */
export const PastDelivery = Schema.Struct({
  ...StopDelivery.fields,
  id: RowId,
  /** When it was changed; null for an attempt that stands. */
  replacedAt: Schema.NullOr(Schema.Date),
  replacedBy: Schema.NullOr(Schema.String),
  /** Why it was changed, when they said. */
  replacedReason: Schema.String,
  /** Its signed receipt was kept (`getPastReceipt`), as another took its place. */
  hasReceipt: Schema.Boolean,
});
export type PastDelivery = typeof PastDelivery.Type;

/**
 * The attempt that says why a BOL still has to go: the last one not delivered, while no
 * delivery stands. Null when it was delivered since, or never came back.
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
 * How a delivery problem was dealt with: goods came back (and were credited, or needed no credit),
 * a credit was raised, its invoice was lowered to what arrived, or none of them.
 */
export const ProblemHandled = Schema.Literals(["return", "credit", "invoice", "no_action"]);
export type ProblemHandled = typeof ProblemHandled.Type;

/**
 * A delivery that was short, damaged or refused, or a carrier or pickup load that was not
 * delivered (docs/transport.md, "Deliveries with a problem"). It stays open until a credit note, a
 * lower quantity on its invoice, or a customer return that is credited or needs no credit, deals
 * with it, or someone says nothing more is needed. A load nobody accepted stays open while its
 * invoice still bills any of it (`stillBilled`). A load that
 * came back on our own truck is not one: it waits on the delivery board for another trip, and only
 * its invoice and its order say so (`InvoiceSummary.deliveryProblem`, `SalesOrder.undelivered`).
 */
export const DeliveryProblem = Schema.Struct({
  outcome: DeliveryOutcome,
  /** What was wrong, as written down at the door. */
  note: Schema.String,
  capturedAt: Schema.Date,
  /** Null while it is open. */
  handled: Schema.NullOr(ProblemHandled),
  /** The BOL's returns still to credit, which keep it open (`CustomerReturn.noCredit`). */
  returnsToCredit: Schema.Array(RowId),
  /**
   * The load was refused or never delivered, and something was credited for it, yet its invoice
   * still bills part of it, such as its pallets. It stays open for the rest.
   */
  stillBilled: Schema.Boolean,
  /** With `no_action`: why nothing more is needed, who said so and when. */
  resolution: Schema.NullOr(
    Schema.Struct({
      note: Schema.String,
      by: Schema.NullOr(Schema.String),
      at: Schema.Date,
    }),
  ),
});
export type DeliveryProblem = typeof DeliveryProblem.Type;

/** Whether a delivery must say who received it: a load that was refused was received by nobody. */
export const receiverNeeded = (outcome: DeliveryOutcome): boolean =>
  outcome !== "refused" && outcome !== "not_delivered";

/** "Short", in the middle of a sentence. */
const PROBLEM_WORDS: Record<DeliveryOutcome, string> = {
  delivered: "delivered",
  short: "delivered short",
  damaged: "delivered damaged",
  refused: "refused at the door",
  not_delivered: "not delivered",
};

/**
 * What the invoice for a BOL says while its delivery problem is open, a load that came back on our
 * own truck and waits to go again included; null when it has none.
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

/** What goods not known to have reached the customer wait for (`NotDeliveredYet`). */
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
 * Why the goods a pending invoice bills are not known to have reached the customer, when nothing
 * went wrong as far as anyone said:
 *
 * - shipped direct: the PO was not sent (`supplier_not_sent`), nothing (`supplier_waiting`) or only
 *   some (`supplier_part`) of it was received while it is open, it was closed with no receipt
 *   (`supplier_unrecorded`) or cancelled (`supplier_cancelled`);
 * - on our truck: on a trip not left (`trip_planned`), out (`trip_out`) or done with no word of it
 *   (`trip_unrecorded`), or on none (`no_trip`);
 * - a pickup not collected (`pickup`), and a carrier's load nobody recorded a delivery of
 *   (`carrier`).
 */
export const NotDeliveredYet = Schema.Struct({
  kind: Schema.Literals(WAITS_FOR),
  despatchNo: RowId,
  poNo: Schema.NullOr(RowId),
  tripNo: Schema.NullOr(RowId),
  /** With `supplier_part`: how much of each line shipped direct has arrived. */
  arrived: Schema.Array(ShortLine),
});
export type NotDeliveredYet = typeof NotDeliveredYet.Type;

/** Whether it is the supplier who has not delivered: likelier to be billed wrong than late. */
export const waitsOnSupplier = (n: Pick<NotDeliveredYet, "kind">) => n.kind.startsWith("supplier");

/** That, in words. `many`: said once of several invoices, so with no numbers of its own. */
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
 * Why a shipped order line counts as late or not delivered, by the same rule as the result itself
 * (docs/sales.md, "On time"). The goods were:
 *
 * - known to have `arrived` on a day, `signed` for and counted as that day, or `shipped` after they
 *   were due, by a carrier that never says when it arrives;
 * - `refused`, brought back and `returned`, or on a BOL since `cancelled`;
 * - still to arrive, for the reason of `NotDeliveredYet` it names.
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
  /** What was written down when it was refused or came back; null for one that did neither. */
  note: Schema.NullOr(Schema.String),
  /** The day it counts as arrived, else that of the trip it is on, else its ship date. */
  on: IsoDate,
  /** The trip it is on now, not one it came back from. */
  tripNo: Schema.NullOr(RowId),
  poNo: Schema.NullOr(RowId),
});
export type NotOnTimeWhy = typeof NotOnTimeWhy.Type;

/** That, in words: "Came back: Customer closed. Going again 01/04/27 on RT-103". */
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
      // A carrier, a pickup or a supplier that brought it back has no trip to go again on.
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
