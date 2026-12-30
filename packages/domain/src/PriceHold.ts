import * as Schema from "effect/Schema";

/**
 * A price-dispute hold on an order or an invoice (docs/sales.md, "Price disputes"): while it is
 * on, none of the order's invoices (or the invoice itself) can be issued. Goods still ship.
 */
export const PriceHold = Schema.Struct({
  /** What is in dispute; "" for staff without `prices.view`, who still see that it is held. */
  reason: Schema.String,
  heldAt: Schema.Date,
  /** Their name, else email; null when nobody was signed in. */
  heldBy: Schema.NullOr(Schema.String),
});
export type PriceHold = typeof PriceHold.Type;

/** Why it is held; null clears the hold. */
export const PriceHoldReason = Schema.NullOr(
  Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(500)),
);
