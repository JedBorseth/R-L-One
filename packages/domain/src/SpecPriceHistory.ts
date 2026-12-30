import * as Schema from "effect/Schema";
import { Code, IsoDate, PositiveInt } from "./Common.ts";
import { IncreaseSince } from "./LastOrder.ts";

/** The currency a quoted price was in; screens show what a USD price is in CAD beside it. */
const PriceCurrency = Schema.Literals(["CAD", "USD"]);

/**
 * One price an item was given at, on a date and at a quantity: what an old quote letter's dated
 * price columns say, a quote sent from RL One, or a customer price increase (docs/departures.md,
 * "Quoted price history per item").
 */
export class SpecPriceHistoryRow extends Schema.Class<SpecPriceHistoryRow>("SpecPriceHistoryRow")({
  pricedOn: IsoDate,
  quantity: PositiveInt,
  /** The price per `priceUnitCode`; null for callers without `prices.view`. */
  price: Schema.NullOr(Schema.Number),
  priceUnitCode: Code,
  currencyCode: PriceCurrency,
  /** The % the source applied on this date, when it says; null for callers without `prices.view`. */
  increasePct: Schema.NullOr(Schema.Number),
  /** Where it came from: the quote letter's file name, "Quote ZZ1001.1", or the increase's name. */
  source: Schema.String,
}) {}

/** One quantity of the latest priced date, with the increases since added. */
export class LastPricedBreak extends Schema.Class<LastPricedBreak>("LastPricedBreak")({
  quantity: PositiveInt,
  priceUnitCode: Code,
  currencyCode: PriceCurrency,
  /** Null for callers without `prices.view`. */
  price: Schema.NullOr(Schema.Number),
  /**
   * The price raised by every increase since, rounded once as a unit price (3 decimals under
   * $10, else cents); null without a price or an increase.
   */
  priceWithIncreases: Schema.NullOr(Schema.Number),
}) {}

/**
 * The latest date the item was quoted at, its prices by quantity, and the customer price
 * increases that have taken effect since (the same rules as `LastOrder`: the item's
 * customer's approved increases effective after the date and on or before today, each at
 * that customer's %, compounded in date order). Staff use it to tell a customer what an
 * old quote is worth now.
 */
export class LastPriced extends Schema.Class<LastPriced>("LastPriced")({
  pricedOn: IsoDate,
  breaks: Schema.Array(LastPricedBreak),
  /** Empty when none has taken effect, and for callers without `prices.view`. */
  increasesSince: Schema.Array(IncreaseSince),
  /** The increases compounded, e.g. 8.15 for +5% then +3%; 0 with none. */
  increasePct: Schema.Number,
}) {}
