import {
  BelowMinimumOrderValue,
  type CurrentUser,
  type IsoDate,
  type PriceSource,
  roundLinePrice,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import { raisedFromSql } from "../shared/PriceToCome.ts";
import { amountIn, isForeign, piecePriceIn, type SaleCurrency } from "./currency.ts";

/** A price as it stood on a date (`price_on`), and the price row it came from. */
const PricedRow = Schema.Struct({
  price: Schema.Number,
  increaseId: Schema.NullOr(Schema.Int),
  increaseName: Schema.NullOr(Schema.String),
  beforePrice: Schema.NullOr(Schema.Number),
  /** The price on file: ahead of `price` while an approved increase waits for its date. */
  current: Schema.Number,
  /** The date `current` starts, when that is after the date asked about. */
  currentFrom: Schema.NullOr(Schema.String),
  /** Break: spec version id and seq. Band: customer price id and from qty. */
  key: Schema.Int,
  sub: Schema.Int,
  /** The break's quantity, or where the band starts. */
  fromQuantity: Schema.Number,
  /** A deliver-to band's delivery address. */
  addressId: Schema.NullOr(Schema.Int),
  addressNumber: Schema.NullOr(Schema.Int),
  addressName: Schema.NullOr(Schema.String),
  /**
   * The currency the prices are in: a break's is always CAD, a band's its price list's. A
   * Canadian dollar row priced for a sale in another currency comes back converted, in it.
   */
  currencyCode: Schema.String,
  /**
   * A band of the list the item's first order started, which nobody has set since: what was
   * paid once, not a price agreed for every quantity.
   */
  startedByOrder: Schema.Boolean,
});
export type PricedRow = typeof PricedRow.Type;
const decodePriced = Schema.decodeUnknownEffect(Schema.Array(PricedRow));

const MinimumRow = Schema.Struct({
  quantity: Schema.Number,
  minOrderValue: Schema.NullOr(Schema.Number),
});
const decodeMinimums = Schema.decodeUnknownEffect(Schema.Array(MinimumRow));
const decodeNumbers = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ value: Schema.NullOr(Schema.Number) })),
);

/** How a line is priced: the price, where it came from and the increase it carries. */
export interface LinePricing {
  readonly price: number;
  readonly source: PriceSource;
  readonly increaseId: number | null;
  readonly beforePrice: number | null;
  /** The price from the date of an approved increase not in effect yet, per the line's unit. */
  readonly toCome: { readonly price: number; readonly from: IsoDate } | null;
  /** The break or band it came from; null for a price given (`OrderPricing.given`). */
  readonly row: PricedRow | null;
}

/** A typed price to 3 decimals, as staff enter them. */
export const samePrice = (a: number, b: number) => roundLinePrice(a) === roundLinePrice(b);

/** A price that is on file: a break of the spec or a band of a price list. */
export interface PriceOnFile extends LinePricing {
  readonly source: "break" | "band";
  readonly row: PricedRow;
}

export const manualPrice = (price: number): LinePricing => ({
  price,
  source: "manual",
  increaseId: null,
  beforePrice: null,
  toCome: null,
  row: null,
});

/** Which of an item's breaks to look for, against a quantity. */
type BreakMatch = "exact" | "atOrBelow" | "above";

const roundTo = (n: number, decimals: number) => Math.round(n * 10 ** decimals) / 10 ** decimals;

/**
 * Breaks and bands hold a price per piece, whatever the spec's price unit (`setQtyBreaks`
 * works it out as cost per 1,000 / 1,000 x markup); an order or invoice line holds its price
 * per its price unit. `per` is the unit's `perValue`: 1 each, 100 per hundred, 1,000 per
 * thousand, and 0 for a lot, whose price is the whole quantity's: a sum of money, so to the
 * cent. Any other is to 3 decimals.
 */
export const toUnitPrice = (perPiece: number, per: number, quantity: number) =>
  per === 0 ? roundTo(perPiece * quantity, 2) : roundTo(perPiece * per, 3);

/**
 * A line's price per its unit back to a price per piece, for a price list: to 8 decimals, as
 * the list keeps it, so that `toUnitPrice` gives a repeat order the same price again.
 */
export const toPiecePrice = (price: number, per: number, quantity: number) =>
  roundTo(per === 0 ? (quantity > 0 ? price / quantity : 0) : price / per, 8);

/**
 * A row in the sale's currency: as it is when already in it (or for a Canadian dollar sale,
 * which takes every row as it is, as before orders had a currency), each price ÷ the rate
 * when in Canadian dollars, else null (a price list in a third currency prices nothing).
 */
const inCurrency = (row: PricedRow, currency: SaleCurrency | undefined): PricedRow | null => {
  if (!isForeign(currency) || row.currencyCode === currency.code) return row;
  if (row.currencyCode !== "CAD") return null;
  return {
    ...row,
    price: piecePriceIn(row.price, currency),
    current: piecePriceIn(row.current, currency),
    beforePrice: row.beforePrice === null ? null : piecePriceIn(row.beforePrice, currency),
    currencyCode: currency.code,
  };
};

/** A break or band (per piece) as a line's price per its unit. */
const pricedFrom = (
  row: PricedRow,
  source: "break" | "band",
  per: number,
  quantity: number,
): PriceOnFile => ({
  price: toUnitPrice(row.price, per, quantity),
  source,
  increaseId: row.increaseId,
  beforePrice:
    row.increaseId === null || row.beforePrice === null
      ? null
      : toUnitPrice(row.beforePrice, per, quantity),
  toCome:
    row.currentFrom === null || row.current === row.price
      ? null
      : { price: toUnitPrice(row.current, per, quantity), from: row.currentFrom as IsoDate },
  row,
});

/** A minimum order value a line was taken below, and who accepted that. */
export interface AcceptedMinimum {
  readonly minOrderValue: number;
  readonly acceptedBy: string;
}

/** Whose price, for how many, and as of when. */
export interface PriceQuery {
  /** Null for a part without a spec: only the customer's bands price it. */
  readonly specVersionId: number | null;
  readonly customerCode: string;
  /** Null before the spec version's first order, when it has no part or price list. */
  readonly partId: number | null;
  readonly quantity: number;
  /**
   * How many of the part the order takes on all its lines, this one included: lines for one item
   * share its break (docs/departures.md, "A price break is set by the item's whole quantity on
   * the order"). Left out, the line's own quantity.
   */
  readonly orderQuantity?: number;
  /** The order's or invoice's date; null for today. */
  readonly asOf: string | null;
  readonly deliveryAddressId: number | null;
  /** The line's price unit: the price comes back per this unit. */
  readonly priceUnitCode: string;
  /**
   * The currency to price in and its rate: the order's, else the customer's at today's
   * rate. Omitted (or CAD) prices as before currencies: every break and band as it is.
   */
  readonly currency?: SaleCurrency;
  /**
   * Only a price quoted for the quantity: null rather than the nearest break's when nothing
   * prices it. For a screen that can't say beside the price that it is another quantity's.
   */
  readonly quotedOnly?: boolean;
}

/**
 * The price of a part for a customer, worked out one way everywhere: order entry, its
 * preview, line amendments and manual invoices (docs/sales.md, "How a line is priced"). Also
 * the minimum order value and cost of a quantity.
 */
export class OrderPricing extends Context.Service<
  OrderPricing,
  {
    /**
     * The price: the spec's break quoted for exactly the quantity, else the customer's band,
     * from the deliver-to list of the delivery address if it has one that applies, else from
     * the default list (go-live questionnaire Q2 and S6, 2026-12-14). When neither prices the
     * quantity, the nearest price on file: the highest break below it, else (below the first
     * break) the first break's or band's, whose `row.fromQuantity` is then above the quantity
     * (docs/departures.md, "A quantity between or below the breaks takes the nearest price").
     * The list a first order started, unless staff have set it since, prices a line only when
     * the item has no break: it would put what one order paid on every other quantity.
     * Null only when the item has no price at all; a $0 break or band counts as none, so a price
     * nobody filled in is never proposed. Per the query's price unit; the row keeps the price
     * per piece.
     *
     * The quantity is `orderQuantity`. The line's own prices it when it is cheaper: sharing the
     * order never costs a line its own break.
     */
    readonly price: (query: PriceQuery) => Effect.Effect<PriceOnFile | null>;
    /**
     * `price` as `proposed`, and every price on file that covers the quantity: the customer's
     * band, and the highest break at or below it, for `orderQuantity` first and then the line's
     * own. Below the first break, that one is offered too, and so is the first order's price.
     */
    readonly options: (query: PriceQuery) => Effect.Effect<{
      readonly proposed: PriceOnFile | null;
      readonly options: ReadonlyArray<PriceOnFile>;
    }>;
    /**
     * A price given for a line: exactly that price, marked with the break or band on file it is
     * the same as (`options`), else as typed by hand. A converted quote's price is its item's
     * break, so it is not taken for one somebody made up.
     */
    readonly given: (query: PriceQuery, price: number) => Effect.Effect<LinePricing>;
    /**
     * The minimum order value of the break a quantity falls in: the highest at or below it,
     * else the smallest (go-live questionnaire Q6), in the sale's currency (a break's own is
     * in Canadian dollars). Null when that break has none.
     */
    readonly minimum: (
      specVersionId: number,
      quantity: number,
      currency: SaleCurrency,
    ) => Effect.Effect<{ readonly breakQuantity: number; readonly minOrderValue: number } | null>;
    /**
     * Refuses a line worth less than the minimum order value, unless `accept`; then returns
     * the minimum and who accepted it, to keep on the line. Null when the line meets it.
     */
    readonly checkMinimum: (line: {
      readonly specVersionId: number;
      readonly quantity: number;
      /**
       * `PriceQuery.orderQuantity`: the minimum is then of the break that many falls in, and held
       * against what that many comes to at this line's price.
       */
      readonly orderQuantity?: number;
      readonly price: number;
      readonly priceUnitCode: string;
      /** What `price` is in. */
      readonly currency: SaleCurrency;
      readonly accept: boolean;
    }) => Effect.Effect<AcceptedMinimum | null, BelowMinimumOrderValue, CurrentUser>;
    /**
     * The line's value, to the cent (`priced_value`); with `orderQuantity`, what that many comes
     * to at the line's price (a lot price is the line's quantity's).
     */
    readonly value: (
      quantity: number,
      price: number,
      priceUnitCode: string,
      orderQuantity?: number,
    ) => Effect.Effect<number>;
    /**
     * A line's price per its unit as the price per piece a price list holds. A price on file
     * keeps its own figure, so converting back loses nothing.
     */
    readonly piecePrice: (
      pricing: LinePricing,
      priceUnitCode: string,
      quantity: number,
    ) => Effect.Effect<number>;
    /**
     * Cost per each at a quantity, in Canadian dollars: the spec's costed break at or below
     * it, else the smallest above it. Null when the spec has no costed break.
     */
    readonly cost: (specVersionId: number, quantity: number) => Effect.Effect<number | null>;
  }
>()("rl-one/sales/OrderPricing") {
  static readonly layer = Layer.effect(
    OrderPricing,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const first = (rows: ReadonlyArray<PricedRow>) => rows[0] ?? null;

      /** How many one price covers (`unit_per`); an unknown unit counts as each. */
      const perValue = (priceUnitCode: string) =>
        sql`SELECT unit_per(${priceUnitCode})::float8 AS value`.pipe(
          Effect.flatMap(decodeNumbers),
          Effect.map((rows) => rows[0]?.value ?? 1),
          Effect.orDie,
        );

      const breakAt = (
        specVersionId: number,
        quantity: number,
        asOf: string | null,
        match: BreakMatch,
      ) =>
        sql`
          SELECT p.price::float8 AS price, p.increase_id AS "increaseId",
                 (SELECT name FROM price_increases WHERE id = p.increase_id) AS "increaseName",
                 p.before_price::float8 AS "beforePrice", b.price_each::float8 AS current,
                 ${sql.literal(raisedFromSql("spec_break", "b.spec_version_id", "b.seq", "d.on_date"))}
                   AS "currentFrom",
                 b.spec_version_id AS key, b.seq AS sub, b.quantity::float8 AS "fromQuantity",
                 NULL::int AS "addressId", NULL::int AS "addressNumber", NULL AS "addressName",
                 'CAD' AS "currencyCode", false AS "startedByOrder"
          FROM spec_qty_breaks b
          CROSS JOIN (SELECT coalesce(${asOf}::date, current_date) AS on_date) d
          CROSS JOIN LATERAL price_on('spec_break', b.spec_version_id, b.seq, b.price_each,
                                      d.on_date) p
          WHERE b.spec_version_id = ${specVersionId} AND b.price_each IS NOT NULL
            AND p.price > 0
            AND ${
              match === "exact"
                ? sql`b.quantity = ${quantity}`
                : match === "atOrBelow"
                  ? sql`b.quantity <= ${quantity}`
                  : sql`b.quantity > ${quantity}`
            }
          ORDER BY ${match === "above" ? sql`b.quantity` : sql`b.quantity DESC`}, b.seq LIMIT 1
        `.pipe(Effect.flatMap(decodePriced), Effect.map(first), Effect.orDie);

      /**
       * The band `query.quantity` falls in, or the first one past it (`above`), of the lists
       * staff have set; `started` looks in the one the item's first order started instead.
       */
      const band = (
        query: PriceQuery & { readonly partId: number },
        which: "at" | "above" | "started" = "at",
      ) => {
        const above = which === "above";
        // The customer's list in the sale's currency first. In another currency, else a
        // Canadian dollar one (converted); a Canadian dollar sale (or one at no rate, from
        // before orders had a currency) falls back to any list, as it always did.
        const foreign = isForeign(query.currency) ? query.currency.code : null;
        const own = query.currency?.code ?? null;
        return sql`
          SELECT p.price::float8 AS price, p.increase_id AS "increaseId",
                 (SELECT name FROM price_increases WHERE id = p.increase_id) AS "increaseName",
                 p.before_price::float8 AS "beforePrice", b.price_each::float8 AS current,
                 ${sql.literal(raisedFromSql("customer_band", "cp.id", "b.from_qty", "d.on_date"))}
                   AS "currentFrom",
                 cp.id AS key, b.from_qty AS sub, b.from_qty::float8 AS "fromQuantity",
                 da.id AS "addressId", da.number AS "addressNumber", da.name AS "addressName",
                 cp.currency_code AS "currencyCode", cp.started_by_order AS "startedByOrder"
          FROM customer_prices cp
          JOIN customer_price_bands b ON b.customer_price_id = cp.id
          LEFT JOIN delivery_addresses da ON da.id = cp.delivery_address_id
          CROSS JOIN (SELECT coalesce(${query.asOf}::date, current_date) AS on_date) d
          CROSS JOIN LATERAL price_on('customer_band', cp.id, b.from_qty, b.price_each,
                                      d.on_date) p
          WHERE cp.customer_code = ${query.customerCode} AND cp.part_id = ${query.partId}
            AND cp.live AND cp.started_by_order = ${which === "started"}
            AND (cp.delivery_address_id IS NULL
                 OR cp.delivery_address_id = ${query.deliveryAddressId}::int)
            AND ${above ? sql`b.from_qty > ${query.quantity}` : sql`b.from_qty <= ${query.quantity}`}
            AND p.price > 0
            ${foreign === null ? sql`` : sql`AND cp.currency_code IN (${foreign}, 'CAD')`}
          ORDER BY cp.delivery_address_id IS NULL,
                   ${own === null ? sql`` : sql`cp.currency_code <> ${own},`}
                   ${above ? sql`b.from_qty` : sql`b.from_qty DESC`}, cp.id
          LIMIT 1
        `.pipe(Effect.flatMap(decodePriced), Effect.map(first), Effect.orDie);
      };

      // Each prices the line at the break or band of `at` pieces: its own quantity, or all the
      // order takes. A lot price is still the line's own quantity's.
      const bandPrice = (
        query: PriceQuery,
        per: number,
        at: number,
        which: "at" | "above" | "started" = "at",
      ) =>
        query.partId === null
          ? Effect.succeed(null)
          : band({ ...query, quantity: at, partId: query.partId }, which).pipe(
              Effect.map((row) => (row && inCurrency(row, query.currency)) ?? null),
              Effect.map((row) => row && pricedFrom(row, "band", per, query.quantity)),
            );
      const breakPrice = (query: PriceQuery, per: number, at: number, match: BreakMatch) =>
        query.specVersionId === null
          ? Effect.succeed(null)
          : breakAt(query.specVersionId, at, query.asOf, match).pipe(
              Effect.map((row) => (row && inCurrency(row, query.currency)) ?? null),
              Effect.map((row) => row && pricedFrom(row, "break", per, query.quantity)),
            );

      /**
       * A foreign-currency account's own list in that currency, priced; null for a Canadian
       * dollar sale or when it has none. It comes before any break: its prices were agreed in
       * that currency, so a Canadian break converted today never undercuts them.
       */
      const ownListPrice = Effect.fn("OrderPricing.ownListPrice")(function* (
        query: PriceQuery,
        per: number,
        at: number,
      ) {
        const currency = query.currency;
        if (!isForeign(currency) || query.partId === null) return null;
        const own = yield* band({ ...query, quantity: at, partId: query.partId });
        return own !== null && own.currencyCode === currency.code
          ? pricedFrom(own, "band", per, query.quantity)
          : null;
      });

      /** The quantities that may price a line: all the order takes of the item, then its own. */
      const quantitiesOf = ({ quantity, orderQuantity }: PriceQuery) =>
        orderQuantity !== undefined && orderQuantity > quantity
          ? [orderQuantity, quantity]
          : [quantity];

      /** The cheapest; of two the same, the first. */
      const cheapest = (prices: ReadonlyArray<PriceOnFile | null>) =>
        prices.reduce(
          (best, next) => (best === null || (next && next.price < best.price) ? next : best),
          null,
        );

      /**
       * When no break is quoted for `at` pieces and no list staff set covers them: the break
       * below, else the first break or band past them, whichever starts nearer (of two the same,
       * the break). An item with no break takes its first order's price, whatever the quantity.
       * With `quotedOnly` only that last one. Null when the item has no price.
       */
      const nearest = Effect.fn("OrderPricing.nearest")(function* (
        query: PriceQuery,
        per: number,
        at: number,
      ) {
        const below = yield* breakPrice(query, per, at, "atOrBelow");
        if (below !== null) return query.quotedOnly ? null : below;
        const fromBreak = yield* breakPrice(query, per, at, "above");
        if (fromBreak === null) {
          const started = yield* bandPrice(query, per, at, "started");
          if (started !== null) return started;
        }
        if (query.quotedOnly) return null;
        const fromBand = yield* bandPrice(query, per, at, "above");
        if (fromBreak === null || fromBand === null) return fromBreak ?? fromBand;
        return fromBand.row.fromQuantity < fromBreak.row.fromQuantity ? fromBand : fromBreak;
      });

      const price = Effect.fn("OrderPricing.price")(function* (query: PriceQuery) {
        const per = yield* perValue(query.priceUnitCode);
        const quantities = quantitiesOf(query);
        const priced = yield* Effect.forEach(quantities, (at) =>
          Effect.gen(function* () {
            return (
              (yield* ownListPrice(query, per, at)) ??
              (yield* breakPrice(query, per, at, "exact")) ??
              (yield* bandPrice(query, per, at))
            );
          }),
        );
        if (priced[0] !== null) return cheapest(priced);
        return cheapest([yield* nearest(query, per, quantities[0]!), ...priced]);
      });

      const options = Effect.fn("OrderPricing.options")(function* (query: PriceQuery) {
        const per = yield* perValue(query.priceUnitCode);
        const quantities = quantitiesOf(query);
        const [priced, started] = yield* Effect.all(
          [
            Effect.forEach(
              quantities,
              (at) =>
                Effect.all(
                  [
                    bandPrice(query, per, at),
                    breakPrice(query, per, at, "atOrBelow"),
                    ownListPrice(query, per, at),
                  ],
                  { concurrency: "unbounded" },
                ).pipe(
                  Effect.map(([fromBand, fromBreak, own]) => ({
                    proposed: own ?? (fromBreak?.row.fromQuantity === at ? fromBreak : fromBand),
                    options: [fromBreak, fromBand].filter((o) => o !== null),
                  })),
                ),
              { concurrency: "unbounded" },
            ),
            bandPrice(query, per, quantities[0]!, "started"),
          ],
          { concurrency: "unbounded" },
        );
        const same = (a: PriceOnFile, b: PriceOnFile) =>
          a.source === b.source && a.row.key === b.row.key && a.row.sub === b.row.sub;
        const together = priced[0]!;
        const near = together.proposed === null ? yield* nearest(query, per, quantities[0]!) : null;
        const all = [...priced.flatMap((p) => p.options), near, started].filter((o) => o !== null);
        return {
          proposed: cheapest([together.proposed ?? near, ...priced.map((p) => p.proposed)]),
          // Both quantities often fall in the same break or band: once is enough.
          options: all.filter((o, i) => all.findIndex((other) => same(o, other)) === i),
        };
      });

      const given = Effect.fn("OrderPricing.given")(function* (query: PriceQuery, price: number) {
        const { proposed, options: onFile } = yield* options(query);
        const same = [proposed, ...onFile].find((o) => o !== null && samePrice(o.price, price));
        if (!same) return manualPrice(price);
        const { source, increaseId, beforePrice, toCome } = same;
        return { price, source, increaseId, beforePrice, toCome, row: null } satisfies LinePricing;
      });

      const minimum = (specVersionId: number, quantity: number, currency: SaleCurrency) =>
        sql`
          SELECT quantity::float8 AS quantity, min_order_value::float8 AS "minOrderValue"
          FROM spec_qty_breaks WHERE spec_version_id = ${specVersionId}
          ORDER BY (quantity <= ${quantity}) DESC,
                   CASE WHEN quantity <= ${quantity} THEN -quantity ELSE quantity END
          LIMIT 1
        `.pipe(
          Effect.flatMap(decodeMinimums),
          Effect.map(([row]) =>
            !row || row.minOrderValue === null
              ? null
              : {
                  breakQuantity: row.quantity,
                  minOrderValue: amountIn(row.minOrderValue, currency),
                },
          ),
          Effect.orDie,
        );

      const value = (
        quantity: number,
        price: number,
        priceUnitCode: string,
        orderQuantity = quantity,
      ) =>
        sql`
          SELECT round(priced_value(${quantity}::numeric, ${price}::numeric, ${priceUnitCode})
                       * ${orderQuantity}::numeric / nullif(${quantity}::numeric, 0), 2)::float8 AS value
        `.pipe(
          Effect.flatMap(decodeNumbers),
          Effect.map((rows) => rows[0]?.value ?? 0),
          Effect.orDie,
        );

      const checkMinimum = Effect.fn("OrderPricing.checkMinimum")(function* (line: {
        readonly specVersionId: number;
        readonly quantity: number;
        readonly orderQuantity?: number;
        readonly price: number;
        readonly priceUnitCode: string;
        readonly currency: SaleCurrency;
        readonly accept: boolean;
      }) {
        const together = line.orderQuantity ?? line.quantity;
        const found = yield* minimum(line.specVersionId, together, line.currency);
        if (!found) return null;
        const lineValue = yield* value(line.quantity, line.price, line.priceUnitCode, together);
        if (lineValue >= found.minOrderValue) return null;
        if (!line.accept) {
          return yield* new BelowMinimumOrderValue({
            breakQuantity: found.breakQuantity,
            minOrderValue: found.minOrderValue,
            lineValue,
            message: `the ${together > line.quantity ? "item's lines are" : "line is"} worth ${lineValue.toFixed(2)}, below the ${found.minOrderValue.toFixed(2)} minimum order value of the ${found.breakQuantity} break`,
          });
        }
        return { minOrderValue: found.minOrderValue, acceptedBy: yield* actorId };
      });

      const cost = (specVersionId: number, quantity: number) =>
        sql`
          SELECT (total_cost_per_1000 / 1000)::float8 AS value FROM spec_qty_breaks
          WHERE spec_version_id = ${specVersionId} AND total_cost_per_1000 IS NOT NULL
          ORDER BY (quantity <= ${quantity}) DESC,
                   CASE WHEN quantity <= ${quantity} THEN -quantity ELSE quantity END
          LIMIT 1
        `.pipe(
          Effect.flatMap(decodeNumbers),
          Effect.map((rows) => rows[0]?.value ?? null),
          Effect.orDie,
        );

      const piecePrice = Effect.fn("OrderPricing.piecePrice")(function* (
        pricing: LinePricing,
        priceUnitCode: string,
        quantity: number,
      ) {
        if (pricing.row !== null) return pricing.row.price;
        return toPiecePrice(pricing.price, yield* perValue(priceUnitCode), quantity);
      });

      return OrderPricing.of({
        price,
        options,
        given,
        minimum,
        checkMinimum,
        value,
        piecePrice,
        cost,
      });
    }),
  );
}
