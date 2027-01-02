import * as Schema from "effect/Schema";
import { Code, IsoDate, PositiveInt } from "./Common.ts";
import { IncreaseSince } from "./LastOrder.ts";

const PriceCurrency = Schema.Literals(["CAD", "USD"]);

/**
 * From an old quote letter's dated price columns, a quote sent from RL One, or a customer price
 * increase (docs/departures.md, "Quoted price history per item").
 */
export class SpecPriceHistoryRow extends Schema.Class<SpecPriceHistoryRow>("SpecPriceHistoryRow")({
  pricedOn: IsoDate,
  quantity: PositiveInt,
  /** Per `priceUnitCode`; null for callers without `prices.view`. */
  price: Schema.NullOr(Schema.Number),
  priceUnitCode: Code,
  currencyCode: PriceCurrency,
  /**
   * The % the source applied on this date, when it says; null for callers without `prices.view`.
   */
  increasePct: Schema.NullOr(Schema.Number),
  /** The quote letter's file name, "Quote ZZ1001.1", or the increase's name. */
  source: Schema.String,
}) {}

export class LastPricedBreak extends Schema.Class<LastPricedBreak>("LastPricedBreak")({
  quantity: PositiveInt,
  priceUnitCode: Code,
  currencyCode: PriceCurrency,
  /** Null for callers without `prices.view`. */
  price: Schema.NullOr(Schema.Number),
  /**
   * Raised by every increase since, rounded once as a unit price (3 decimals under $10, else
   * cents); null without a price or an increase.
   */
  priceWithIncreases: Schema.NullOr(Schema.Number),
}) {}

/**
 * The latest date the item was quoted at, and the customer price increases that have taken effect
 * since (the same rules as `LastOrder`). Staff use it to tell a customer what an old quote is worth
 * now.
 */
export class LastPriced extends Schema.Class<LastPriced>("LastPriced")({
  pricedOn: IsoDate,
  breaks: Schema.Array(LastPricedBreak),
  /** Empty when none has taken effect, and for callers without `prices.view`. */
  increasesSince: Schema.Array(IncreaseSince),
  /** The increases compounded, e.g. 8.15 for +5% then +3%. */
  increasePct: Schema.Number,
}) {}
