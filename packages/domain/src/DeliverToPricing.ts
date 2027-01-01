import * as Schema from "effect/Schema";
import { AccountCode, atMost, NonNegative, NonNegativeInt, RowId } from "./Common.ts";
import { ItemNo } from "./ItemNumber.ts";

/**
 * Pricing a deliver-to price list against cost (OrderlineBOX `PCKt015a`, opened from the
 * deliver-to prices `PCKt001dd`): each band's cost per piece from the item's costing (the
 * quantity break it falls in, as the costing engine wrote it, docs/quoting.md), its markup
 * ("allowance") and gross margin, a recost onto today's cost that keeps each band's markup,
 * and approving the prices, which records the cost each was set against.
 *
 * Pure helpers, shared by the server and the dialog that works them out as staff type.
 */

/**
 * One band of a deliver-to list with its cost, both in the list's currency. Costs are null for
 * staff without `costs.view`.
 */
export const DeliverToPricingBand = Schema.Struct({
  fromQty: NonNegativeInt,
  priceEach: NonNegative,
  /** Today's cost per piece at this quantity; null when the item has no costed break. */
  costEach: Schema.NullOr(Schema.Number),
  /** The cost per piece the price was approved against; null until approved here. */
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
  /** The list's currency. Its bands' costs are converted to it at today's US$ selling rate. */
  currencyCode: Schema.String,
  /** When the prices were last approved here, and by whom; null since any other change. */
  approvedAt: Schema.NullOr(Schema.Date),
  approvedBy: Schema.NullOr(Schema.String),
  /** The item's price unit's `perValue`: 1 each, 1,000 per thousand, 0 a lot. */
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
  ).pipe(Schema.check(Schema.isMinLength(1), Schema.isMaxLength(10))),
  /** Written to the price history; defaults to "Deliver-to prices approved". */
  reason: Schema.optionalKey(Schema.NonEmptyString),
});
export type ApproveDeliverToPricesInput = typeof ApproveDeliverToPricesInput.Type;

/** Prices worked out here are to 4 decimals; the screen rounds them on (`shownPriceEach`). */
const round4 = (v: number) => Math.round(v * 10_000) / 10_000;

/** Markup ("allowance") of a price over its cost, %; null without a cost. */
export const markupPctOf = (price: number, cost: number | null): number | null =>
  cost === null || cost <= 0 ? null : Math.round((price / cost - 1) * 10_000) / 100;

/** Gross margin of a price, % of the price; null without a cost or a price. */
export const marginPctOf = (price: number, cost: number | null): number | null =>
  cost === null || price <= 0 ? null : Math.round(((price - cost) / price) * 10_000) / 100;

/** The price that puts `markupPct` on `cost`. */
export const priceFromMarkup = (cost: number, markupPct: number) =>
  round4(cost * (1 + markupPct / 100));

/** The price that makes `marginPct` of the price; null for a margin of 100% or more. */
export const priceFromMarginPct = (cost: number, marginPct: number): number | null =>
  marginPct >= 100 ? null : round4(cost / (1 - marginPct / 100));

/**
 * A band's price recosted onto today's cost, keeping the markup it was approved at (else the
 * markup it has over today's cost, so the price stays). Unchanged without both costs.
 */
export const recostedPrice = (band: DeliverToPricingBand): number => {
  if (band.costEach === null || band.costEach <= 0) return band.priceEach;
  if (band.approvedCostEach === null || band.approvedCostEach <= 0) return band.priceEach;
  // The same cost (kept to 6 decimals) leaves the price as it is, unrounded.
  if (Math.abs(band.costEach - band.approvedCostEach) < 0.000001) return band.priceEach;
  return round4((band.priceEach * band.costEach) / band.approvedCostEach);
};
