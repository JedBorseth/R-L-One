import * as Schema from "effect/Schema";
import { Code, IsoDate, PositiveInt, RowId } from "./Common.ts";

/**
 * A customer price increase that took effect after a date, at that customer's % (the same
 * fields as `QuoteIncreaseApplied`; this file stays free of Quote.ts, which Spec.ts can't
 * import).
 */
export const IncreaseSince = Schema.Struct({
  id: RowId,
  name: Schema.String,
  effectiveDate: IsoDate,
  pct: Schema.Number,
});
export type IncreaseSince = typeof IncreaseSince.Type;

/**
 * The last time the customer ordered an item (any version of the spec), what it cost them,
 * and the customer price increases that have taken effect since (docs/sales.md, "The last
 * order and the increases since"). Shown on the item and on an order line being entered, so
 * a reorder years later can be priced from the last price plus every increase since.
 *
 * The increases are the customer's approved ones, record-only ones included, effective after
 * the last order's date and on or before the date asked about (the order's date, else
 * today), each at that customer's %, compounded in date order (as `QuotePriceIncrease`).
 */
export class LastOrder extends Schema.Class<LastOrder>("LastOrder")({
  orderNo: Schema.Int,
  lineNo: Schema.Int,
  orderDate: IsoDate,
  /** The spec version that was ordered. */
  versionNo: PositiveInt,
  quantity: Schema.Number,
  priceUnitCode: Code,
  /** The order's currency, which the prices are in, and its rate to Canadian dollars. */
  currencyCode: Code,
  exchangeRate: Schema.NullOr(Schema.Number),
  /** The line's price per its unit; null for callers without `prices.view`. */
  price: Schema.NullOr(Schema.Number),
  /** Empty when none has taken effect, and for callers without `prices.view`. */
  increasesSince: Schema.Array(IncreaseSince),
  /** The increases compounded, e.g. 8.15 for +5% then +3%; 0 with none. */
  increasePct: Schema.Number,
  /**
   * The last price raised by every increase since, rounded once as a unit price (3
   * decimals); null without a price or an increase.
   */
  priceWithIncreases: Schema.NullOr(Schema.Number),
}) {}
