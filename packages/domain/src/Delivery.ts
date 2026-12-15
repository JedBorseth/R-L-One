import * as Schema from "effect/Schema";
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

/** What a new customer starts with. */
export const DEFAULT_DELIVERY_TERMS: DeliveryTerms = {
  deliveryMethod: "own_truck",
  deliveryWindow: "any",
  freightTerms: "prepaid",
  callAhead: false,
  callAheadNote: "",
};

/**
 * How a delivery went, as the driver records it at the door: all good, or short, damaged or
 * refused (rl-erp's exceptions).
 */
export const DeliveryOutcome = Schema.Literals(["delivered", "short", "damaged", "refused"]);
export type DeliveryOutcome = typeof DeliveryOutcome.Type;

export const DELIVERY_OUTCOME_LABELS: Record<DeliveryOutcome, string> = {
  delivered: "All good",
  short: "Short",
  damaged: "Damaged",
  refused: "Refused",
};

/**
 * A despatch's delivery as the driver recorded it (driver mode, docs/transport.md). The
 * signature and photo go into the despatch's proof of delivery.
 */
export const StopDelivery = Schema.Struct({
  tripNo: Schema.NullOr(Schema.Int),
  outcome: DeliveryOutcome,
  /** Who signed for it. */
  receiverName: Schema.String,
  /** What was wrong, or where it was left. */
  note: Schema.String,
  /** Where the phone was when it was signed; null without a fix. */
  location: Schema.NullOr(GeoPoint),
  /** When it was signed, by the phone's clock. */
  capturedAt: Schema.Date,
  /** The member of staff who sent it in. */
  recordedBy: Schema.NullOr(Schema.String),
});
export type StopDelivery = typeof StopDelivery.Type;
