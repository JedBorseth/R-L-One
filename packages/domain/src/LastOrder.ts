import * as Schema from "effect/Schema";
import { Code, IsoDate, PositiveInt, RowId } from "./Common.ts";

/**
 * At that customer's % (the same fields as `QuoteIncreaseApplied`; this file stays free of
 * Quote.ts, which Spec.ts can't import).
 */
export const IncreaseSince = Schema.Struct({
  id: RowId,
  name: Schema.String,
  effectiveDate: IsoDate,
  pct: Schema.Number,
});

/**
 * The last time the customer ordered an item (any version), what it cost them, and their approved
 * price increases effective since, up to the date asked about, compounded in date order, so a
 * reorder years later can be priced from it (docs/sales.md, "The last order and the increases
 * since").
 */
export class LastOrder extends Schema.Class<LastOrder>("LastOrder")({
  orderNo: Schema.Int,
  lineNo: Schema.Int,
  orderDate: IsoDate,
  versionNo: PositiveInt,
  quantity: Schema.Number,
  priceUnitCode: Code,
  /** The order's, which the prices are in; the rate is to Canadian dollars. */
  currencyCode: Code,
  exchangeRate: Schema.NullOr(Schema.Number),
  /** Per its unit; null without `prices.view`. */
  price: Schema.NullOr(Schema.Number),
  /** Empty without `prices.view`. */
  increasesSince: Schema.Array(IncreaseSince),
  /** Compounded: 8.15 for +5% then +3%; 0 with none. */
  increasePct: Schema.Number,
  /** Rounded once as a unit price (3 decimals); null without a price or an increase. */
  priceWithIncreases: Schema.NullOr(Schema.Number),
}) {}
