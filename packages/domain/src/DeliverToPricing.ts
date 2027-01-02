import * as Schema from "effect/Schema";
import { AccountCode, atMost, NonNegative, NonNegativeInt, RowId } from "./Common.ts";
import { ItemNo } from "./ItemNumber.ts";

/**
 * Pricing a deliver-to price list against cost (docs/quoting.md): each band's cost per piece from
 * the item's costing, its markup and gross margin, a recost onto today's cost that keeps each
 * band's markup, and approving the prices, which records the cost each was set against. Shared by
 * the server and the dialog that works them out as staff type.
 */

/** In the list's currency. Costs are null for staff without `costs.view`. */
export const DeliverToPricingBand = Schema.Struct({
  fromQty: NonNegativeInt,
  priceEach: NonNegative,
  /** Today's, per piece at this quantity; null when the item has no costed break. */
  costEach: Schema.NullOr(Schema.Number),
  /** The cost the price was approved against; null until approved here. */
  approvedCostEach: Schema.NullOr(Schema.Number),
});
export type DeliverToPricingBand = typeof DeliverToPricingBand.Type;

export const DeliverToPricing = Schema.Struct({
  customerPriceId: RowId,
  customerCode: AccountCode,
  partNo: Schema.String,
  specNo: Schema.NullOr(ItemNo),
  versionNo: Schema.NullOr(Schema.Int),
  deliveryAddressNumber: Schema.Int,
  deliveryAddressName: Schema.String,
  /** The list's. Its bands' costs are converted to it at today's US$ selling rate. */
  currencyCode: Schema.String,
  /** Null since any other change. */
  approvedAt: Schema.NullOr(Schema.Date),
  approvedBy: Schema.NullOr(Schema.String),
  /** `perValue`: 1 each, 1,000 per thousand, 0 a lot. */
  priceUnitPer: NonNegative,
  bands: Schema.Array(DeliverToPricingBand),
});
export type DeliverToPricing = typeof DeliverToPricing.Type;

export const ApproveDeliverToPricesInput = Schema.Struct({
  customerPriceId: RowId,
  /** Replaces every band, as `setCustomerPriceBands` does. `fromQty` unique. */
  bands: Schema.Array(
    Schema.Struct({
      fromQty: NonNegativeInt.check(atMost("quantity")),
      priceEach: NonNegative.check(atMost("price")),
    }),
  ).check(Schema.isMinLength(1), Schema.isMaxLength(10)),
  /** Written to the price history; defaults to "Deliver-to prices approved". */
  reason: Schema.optionalKey(Schema.NonEmptyString),
});
export type ApproveDeliverToPricesInput = typeof ApproveDeliverToPricesInput.Type;

/** The screen rounds them on (`shownPriceEach`). */
const round4 = (v: number) => Math.round(v * 10_000) / 10_000;

/** % over cost; null without a cost. */
export const markupPctOf = (price: number, cost: number | null): number | null =>
  cost === null || cost <= 0 ? null : Math.round((price / cost - 1) * 10_000) / 100;

/** % of the price; null without a cost or a price. */
export const marginPctOf = (price: number, cost: number | null): number | null =>
  cost === null || price <= 0 ? null : Math.round(((price - cost) / price) * 10_000) / 100;

export const priceFromMarkup = (cost: number, markupPct: number) =>
  round4(cost * (1 + markupPct / 100));

/** Null for a margin of 100% or more. */
export const priceFromMarginPct = (cost: number, marginPct: number): number | null =>
  marginPct >= 100 ? null : round4(cost / (1 - marginPct / 100));

/** Onto today's cost, keeping the markup it was approved at. Unchanged without both costs. */
export const recostedPrice = (band: DeliverToPricingBand): number => {
  if (band.costEach === null || band.costEach <= 0) return band.priceEach;
  if (band.approvedCostEach === null || band.approvedCostEach <= 0) return band.priceEach;
  // The same cost (kept to 6 decimals) leaves the price as it is, unrounded.
  if (Math.abs(band.costEach - band.approvedCostEach) < 0.000001) return band.priceEach;
  return round4((band.priceEach * band.costEach) / band.approvedCostEach);
};
