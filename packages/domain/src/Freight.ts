import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { Authentication, Forbidden } from "./Auth.ts";
import {
  AccountCode,
  AlreadyExists,
  atMost,
  Code,
  NonNegative,
  NonNegativeUpTo,
  NotFound,
  Positive,
  RowId,
  UnknownReference,
  ValidationFailed,
  within,
} from "./Common.ts";
import { FREIGHT_SERVICES } from "./FreightRates.ts";

/**
 * Freight on a despatch (docs/transport.md, "Freight"). OrderlineBOX adds a delivery charge
 * for accounts that tick Apply Delivery Charge, worked out from the delivery code (PCKm017),
 * the zone of the delivery post code (PCKm020, PCKm027) or the default delivery cost per
 * pallet (PCKm019). How RL Packaging charges freight is still the owner's decision (go-live
 * questionnaire A14, D3), so one setting picks the method and it starts at `none`: no
 * freight is added until someone picks another.
 */

/** How freight is worked out for a despatch. */
export const FreightMethod = Schema.Literals([
  "none",
  "delivery_code",
  "zone",
  "default_cost",
  "rate_card",
]);
export type FreightMethod = typeof FreightMethod.Type;

export const FREIGHT_METHOD_LABELS: Record<FreightMethod, string> = {
  none: "No automatic freight",
  delivery_code: "Delivery code price",
  zone: "Zone of the delivery post code",
  default_cost: "Default delivery cost per pallet",
  rate_card: "Zone rate card",
};

/** How a despatch's freight line came about: a method, or typed by staff (`manual`). */
export const FreightLineMethod = Schema.Literals([
  "delivery_code",
  "zone",
  "default_cost",
  "rate_card",
  "manual",
]);
export type FreightLineMethod = typeof FreightLineMethod.Type;

const FreightDescription = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200));

/** Freight typed by staff: what the invoice line says and its amount. */
export const FreightLineInput = Schema.Struct({
  description: FreightDescription,
  amount: NonNegative.check(atMost("amount")),
});
export type FreightLineInput = typeof FreightLineInput.Type;

/** The freight line on a despatch (and its invoice). */
export const FreightLine = Schema.Struct({
  method: FreightLineMethod,
  description: Schema.String,
  /** Null for staff without `prices.view`. */
  amount: Schema.NullOr(Schema.Number),
});
export type FreightLine = typeof FreightLine.Type;

/** The freight the settings give for a despatch, with how it was worked out. */
export const FreightProposal = Schema.Struct({
  ...FreightLine.fields,
  /** How the amount was reached, e.g. "Zone ZZN from post code V5A: 3 pallets × 25.00". */
  basis: Schema.String,
});
export type FreightProposal = typeof FreightProposal.Type;

export const FreightProposalResult = Schema.Struct({
  method: FreightMethod,
  /** Null when no freight applies; `reason` says why. */
  proposal: Schema.NullOr(FreightProposal),
  /** Why there is no proposal ("" when there is one). */
  reason: Schema.String,
});
export type FreightProposalResult = typeof FreightProposalResult.Type;

export const ProposeDespatchFreightPayload = Schema.Struct({
  customerCode: AccountCode,
  /** Where the goods go; null or omitted for the account's own address. */
  deliveryAddressId: Schema.optionalKey(Schema.NullOr(RowId)),
  lines: Schema.Array(
    Schema.Struct({
      salesOrderLineId: RowId,
      quantity: Positive.check(atMost("quantity")),
      palletCount: Schema.optionalKey(
        Schema.Int.check(within("pallets")).check(Schema.isGreaterThanOrEqualTo(0)),
      ),
    }),
  ).check(Schema.isMinLength(1)),
  /** Pallets on the whole despatch; defaults to the lines' pallets. */
  palletCount: Schema.optionalKey(
    Schema.Int.check(within("pallets")).check(Schema.isGreaterThanOrEqualTo(0)),
  ),
  grossWeight: Schema.optionalKey(NonNegative),
  volume: Schema.optionalKey(NonNegative),
});
export type ProposeDespatchFreightPayload = typeof ProposeDespatchFreightPayload.Type;

const PalletQty = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100_000 }));
const PalletCost = NonNegativeUpTo(9_999_999);
const PalletInches = Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 999 }));

/**
 * The freight method and PCKm019's default delivery costs: the cost of a pallet of single
 * and double wall, how many sheets stack on one, and the standard pallet size.
 */
export const FreightSettings = Schema.Struct({
  method: FreightMethod,
  /** Null for staff without `prices.view`. */
  singleWallCost: Schema.NullOr(Schema.Number),
  doubleWallCost: Schema.NullOr(Schema.Number),
  singleWallQty: Schema.Int,
  doubleWallQty: Schema.Int,
  palletLengthIn: Schema.Number,
  palletWidthIn: Schema.Number,
  /** Fuel on top of every zone rate, %. */
  fuelPct: Schema.Number,
  updatedAt: Schema.Date,
});
export type FreightSettings = typeof FreightSettings.Type;

/** The settings to change: one left out keeps what is saved. */
export const UpdateFreightSettingsPayload = Schema.Struct({
  method: FreightMethod,
  singleWallCost: PalletCost,
  doubleWallCost: PalletCost,
  singleWallQty: PalletQty,
  doubleWallQty: PalletQty,
  palletLengthIn: PalletInches,
  palletWidthIn: PalletInches,
  fuelPct: NonNegativeUpTo(100),
}).mapFields(Struct.map(Schema.optionalKey));
export type UpdateFreightSettingsPayload = typeof UpdateFreightSettingsPayload.Type;

/** The colours a post code can be highlighted in on the schedules (PCKm020). */
export const PostCodeColour = Schema.Literals([
  "orange",
  "pink",
  "yellow",
  "green",
  "purple",
  "red",
  "blue",
]);
export type PostCodeColour = typeof PostCodeColour.Type;

/**
 * A post code mapped to a zone (PCKm020). With `allCodes` it covers every post code that
 * starts with it ("V5A" covers V5A 1A1); without, only that post code. Stored upper case
 * without spaces.
 */
export const DeliveryPostCode = Schema.Struct({
  postcode: Schema.String,
  allCodes: Schema.Boolean,
  zoneCode: Schema.String,
  zoneDescription: Schema.String,
  /** The post code's own delivery price, used before the zone's; null when it has none. */
  price: Schema.NullOr(Schema.Number),
  priceUnit: Schema.NullOr(Schema.String),
  colour: Schema.NullOr(PostCodeColour),
});
export type DeliveryPostCode = typeof DeliveryPostCode.Type;

/** A post code as typed: letters, digits and spaces; the spaces are dropped. */
export const PostCodeInput = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9 -]{0,11}$/),
);

/** Upper case without spaces or dashes: how post codes are stored and matched. */
export const normalisePostCode = (postcode: string) =>
  postcode.toUpperCase().replace(/[^A-Z0-9]/g, "");

export const SaveDeliveryPostCodePayload = Schema.Struct({
  postcode: PostCodeInput,
  /** Adding one: refused (`AlreadyExists`) when the post code is already listed. */
  create: Schema.optionalKey(Schema.Boolean),
  allCodes: Schema.optionalKey(Schema.Boolean),
  /** Adding one needs it; left out of a change, it stays as it is. */
  zoneCode: Schema.optionalKey(Code),
  /** Omitted keeps the price already saved; null clears it. Both or neither. */
  price: Schema.optionalKey(Schema.NullOr(NonNegativeUpTo(9_999_999))),
  priceUnit: Schema.optionalKey(Schema.NullOr(Code)),
  colour: Schema.optionalKey(Schema.NullOr(PostCodeColour)),
});
export type SaveDeliveryPostCodePayload = typeof SaveDeliveryPostCodePayload.Type;

/** What kind of delivery it is; each has its own rates on the rate card. */
const ServiceLevel = Schema.Literals(FREIGHT_SERVICES);

const ZoneRate = NonNegativeUpTo(9_999_999);

/** A zone's rates from this many pallets up, CAD (`FreightBand`). */
export const FreightZoneBand = Schema.Struct({
  fromPallets: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 999 })),
  standard: Schema.NullOr(ZoneRate),
  heavy: Schema.NullOr(ZoneRate),
  rush: Schema.NullOr(ZoneRate),
});
export type FreightZoneBand = typeof FreightZoneBand.Type;

const RatePer = Schema.Literals(["pallet", "trip"]);

/**
 * A zone on the rate card (docs/transport.md, "The zone rate card"): what a delivery there
 * costs by its pallets and service, and the cities in it. Its post codes are the delivery post
 * codes mapped to the zone.
 */
export const FreightZone = Schema.Struct({
  zoneCode: Schema.String,
  zoneName: Schema.String,
  ratePer: RatePer,
  minimum: Schema.Number,
  cities: Schema.Array(Schema.String),
  /** Lowest number of pallets first. */
  rates: Schema.Array(FreightZoneBand),
});
export type FreightZone = typeof FreightZone.Type;

/** Staff without `prices.view` get no zones, as the card is all prices. */
export const FreightRateCard = Schema.Struct({
  fuelPct: Schema.Number,
  zones: Schema.Array(FreightZone),
});
export type FreightRateCard = typeof FreightRateCard.Type;

export const SaveFreightZonePayload = Schema.Struct({
  zoneCode: Code,
  ratePer: RatePer,
  minimum: ZoneRate,
  cities: Schema.Array(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(60))).check(
    Schema.isMaxLength(200),
  ),
  rates: Schema.Array(FreightZoneBand).check(Schema.isMinLength(1), Schema.isMaxLength(20)),
});
export type SaveFreightZonePayload = typeof SaveFreightZonePayload.Type;

export const ProposeFreightPayload = Schema.Struct({
  customerCode: AccountCode,
  /**
   * Where the goods go: one of the customer's delivery addresses, or null for the account's own
   * address. Left out: its default delivery address, else the account's own.
   */
  deliveryAddressId: Schema.optionalKey(Schema.NullOr(RowId)),
  pallets: Schema.optionalKey(
    Schema.NullOr(Schema.Int.check(within("pallets")).check(Schema.isGreaterThanOrEqualTo(0))),
  ),
  service: Schema.optionalKey(ServiceLevel),
});
export type ProposeFreightPayload = typeof ProposeFreightPayload.Type;

/** What the rate card gives for a delivery; an amount only when the card can price it. */
export const FreightEstimate = Schema.Struct({
  /** The zone the address is in; null when it is in none. */
  zoneCode: Schema.NullOr(Schema.String),
  /** What the charge line says: "Freight: Local". */
  description: Schema.String,
  /** CAD; null when there is none (`reason`) and for staff without `prices.view`. */
  amount: Schema.NullOr(Schema.Number),
  basis: Schema.String,
  /** Why there is no amount ("" when there is one). */
  reason: Schema.String,
});
export type FreightEstimate = typeof FreightEstimate.Type;

export class FreightRpcs extends RpcGroup.make(
  Rpc.make("getFreightSettings", {
    success: FreightSettings,
  }),
  Rpc.make("updateFreightSettings", {
    payload: UpdateFreightSettingsPayload,
    success: FreightSettings,
  }),
  Rpc.make("listDeliveryPostCodes", {
    success: Schema.Array(DeliveryPostCode),
  }),
  /** Adds the post code, or, without `create`, changes the one already there. */
  Rpc.make("saveDeliveryPostCode", {
    payload: SaveDeliveryPostCodePayload,
    success: DeliveryPostCode,
    error: Schema.Union([AlreadyExists, UnknownReference, ValidationFailed]),
  }),
  Rpc.make("deleteDeliveryPostCode", {
    payload: { postcode: PostCodeInput },
    success: Schema.Void,
    error: NotFound,
  }),
  /** The freight the settings give for a despatch about to be made. */
  Rpc.make("proposeDespatchFreight", {
    payload: ProposeDespatchFreightPayload,
    success: FreightProposalResult,
    error: NotFound,
  }),
  Rpc.make("getFreightRateCard", { success: FreightRateCard }),
  /** Puts a zone on the rate card, or replaces its rates and cities. */
  Rpc.make("saveFreightZone", {
    payload: SaveFreightZonePayload,
    success: FreightZone,
    error: Schema.Union([Forbidden, UnknownReference, ValidationFailed]),
  }),
  Rpc.make("deleteFreightZone", {
    payload: { zoneCode: Code },
    success: Schema.Void,
    error: NotFound,
  }),
  /** The freight the rate card gives for a delivery to one of a customer's addresses. */
  Rpc.make("proposeFreight", {
    payload: ProposeFreightPayload,
    success: FreightEstimate,
    error: NotFound,
  }),
).middleware(Authentication) {}
