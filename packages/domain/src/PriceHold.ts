import * as Schema from "effect/Schema";

/**
 * docs/sales.md, "Price disputes": while it is on, none of the order's invoices (or the invoice
 * itself) can be issued. Goods still ship.
 */
export const PriceHold = Schema.Struct({
  /** "" without `prices.view`; that it is held still shows. */
  reason: Schema.String,
  heldAt: Schema.Date,
  /** Their name, else email; null when nobody was signed in. */
  heldBy: Schema.NullOr(Schema.String),
});
export type PriceHold = typeof PriceHold.Type;

/** Null clears the hold. */
export const PriceHoldReason = Schema.NullOr(
  Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(500)),
);
