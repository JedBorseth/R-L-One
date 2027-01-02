import {
  BelowMinimumOrderValue,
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
import { atOnce } from "../shared/atOnce.ts";
import { raisedFromSql } from "../shared/PriceToCome.ts";
import { rowsOf } from "../shared/rows.ts";
import { amountIn, isForeign, piecePriceIn, type SaleCurrency } from "./currency.ts";

/** A price as it stood on a date (`price_on`), and the price row it came from. */
const pricedRow = {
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
  /** A break's is always CAD, a band's its price list's. */
  currencyCode: Schema.String,
  /** The list the item's first order started: what was paid once, not agreed for every quantity. */
  startedByOrder: Schema.Boolean,
};
const readPriced = rowsOf(pricedRow);
type PricedRow = Effect.Success<ReturnType<typeof readPriced>>[number];

const readMinimums = rowsOf({
  quantity: Schema.Number,
  minOrderValue: Schema.NullOr(Schema.Number),
});
const readNumbers = rowsOf({ value: Schema.NullOr(Schema.Number) });
/** The one number a query answers, as `value`; null for none. */
const numberOf = <E, R>(query: Effect.Effect<ReadonlyArray<unknown>, E, R>) =>
  Effect.map(readNumbers(query), ([row]) => row?.value ?? null);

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

type BreakMatch = "exact" | "atOrBelow" | "above";
type BandMatch = "at" | "above" | "started";

const roundTo = (n: number, decimals: number) => Math.round(n * 10 ** decimals) / 10 ** decimals;

/**
 * Breaks and bands are per piece, a line's price per its unit. `per` is 1, 100, 1,000, or 0 for a
 * lot: the whole quantity's price, so to the cent.
 */
export const toUnitPrice = (perPiece: number, per: number, quantity: number) =>
  per === 0 ? roundTo(perPiece * quantity, 2) : roundTo(perPiece * per, 3);

/** To 8 decimals, as a price list keeps it, so `toUnitPrice` gives a repeat the same price. */
export const toPiecePrice = (price: number, per: number, quantity: number) =>
  roundTo(per === 0 ? (quantity > 0 ? price / quantity : 0) : price / per, 8);

/** Null for a price list in a third currency. A Canadian dollar sale takes every row as it is. */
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

/** A break or band (per piece) as the line's price per its unit, in its currency. */
const pricedFrom = (
  onFile: PricedRow | undefined,
  source: "break" | "band",
  per: number,
  { quantity, currency }: PriceQuery,
): PriceOnFile | null => {
  const row = onFile && inCurrency(onFile, currency);
  if (!row) return null;
  return {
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
  };
};

const PRICED_COLUMNS = (target: "spec_break" | "customer_band", key: string, sub: string) => `
  p.price::float8 AS price, p.increase_id AS "increaseId",
  (SELECT name FROM price_increases WHERE id = p.increase_id) AS "increaseName",
  p.before_price::float8 AS "beforePrice", b.price_each::float8 AS current,
  ${raisedFromSql(target, key, sub, "d.on_date")} AS "currentFrom", ${key} AS key, ${sub} AS sub`;
const PRICED_ON = (target: "spec_break" | "customer_band", key: string, sub: string) =>
  `CROSS JOIN LATERAL price_on('${target}', ${key}, ${sub}, b.price_each, d.on_date) p`;

export interface PriceQuery {
  /** Null for a part without a spec: only the customer's bands price it. */
  readonly specVersionId: number | null;
  readonly customerCode: string;
  /** Null before the spec version's first order, when it has no part or price list. */
  readonly partId: number | null;
  readonly quantity: number;
  /** Lines for one item share its break. Left out, the line's own quantity. */
  readonly orderQuantity?: number;
  /** The order's or invoice's date; null for today. */
  readonly asOf: string | null;
  readonly deliveryAddressId: number | null;
  readonly priceUnitCode: string;
  /** Omitted (or CAD) takes every break and band as it is. */
  readonly currency?: SaleCurrency;
  /** For a screen that can't say beside the price that it is another quantity's. */
  readonly quotedOnly?: boolean;
}

/**
 * The price of a part for a customer, worked out one way everywhere (docs/sales.md, "How a line is
 * priced").
 */
export class OrderPricing extends Context.Service<OrderPricing>()("rl-one/sales/OrderPricing", {
  make: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const perValue = (priceUnitCode: string) =>
      sql`SELECT unit_per(${priceUnitCode})::float8 AS value`.pipe(
        numberOf,
        Effect.map((per) => per ?? 1),
      );

    // At the break or band of `at` pieces. A lot price is still the line's own quantity's.
    const breakPrice = Effect.fn("OrderPricing.breakPrice")(function* (
      query: PriceQuery,
      per: number,
      at: number,
      match: BreakMatch,
    ) {
      if (query.specVersionId === null) return null;
      const [row] = yield* sql`
          SELECT ${sql.literal(PRICED_COLUMNS("spec_break", "b.spec_version_id", "b.seq"))},
                 b.quantity::float8 AS "fromQuantity",
                 NULL::int AS "addressId", NULL::int AS "addressNumber", NULL AS "addressName",
                 'CAD' AS "currencyCode", false AS "startedByOrder"
          FROM spec_qty_breaks b
          CROSS JOIN (SELECT coalesce(${query.asOf}::date, current_date) AS on_date) d
          ${sql.literal(PRICED_ON("spec_break", "b.spec_version_id", "b.seq"))}
          WHERE b.spec_version_id = ${query.specVersionId} AND b.price_each IS NOT NULL
            AND p.price > 0
            AND b.quantity ${sql.literal({ exact: "=", atOrBelow: "<=", above: ">" }[match])} ${at}
          ORDER BY b.quantity ${sql.literal(match === "above" ? "" : "DESC")}, b.seq LIMIT 1
        `.pipe(readPriced);
      return pricedFrom(row, "break", per, query);
    });

    /**
     * `above` is the first band past `at`; `started` looks in the list the item's first order
     * started.
     */
    const band = (query: PriceQuery, at: number, which: BandMatch) => {
      const above = which === "above";
      // The list in the sale's currency first, else a Canadian dollar one, converted. A Canadian
      // dollar sale falls back to any list.
      const foreign = isForeign(query.currency) ? query.currency.code : null;
      const own = query.currency?.code ?? null;
      return sql`
          SELECT ${sql.literal(PRICED_COLUMNS("customer_band", "cp.id", "b.from_qty"))},
                 b.from_qty::float8 AS "fromQuantity",
                 da.id AS "addressId", da.number AS "addressNumber", da.name AS "addressName",
                 cp.currency_code AS "currencyCode", cp.started_by_order AS "startedByOrder"
          FROM customer_prices cp
          JOIN customer_price_bands b ON b.customer_price_id = cp.id
          LEFT JOIN delivery_addresses da ON da.id = cp.delivery_address_id
          CROSS JOIN (SELECT coalesce(${query.asOf}::date, current_date) AS on_date) d
          ${sql.literal(PRICED_ON("customer_band", "cp.id", "b.from_qty"))}
          WHERE cp.customer_code = ${query.customerCode} AND cp.part_id = ${query.partId}
            AND cp.live AND cp.started_by_order = ${which === "started"}
            AND (cp.delivery_address_id IS NULL
                 OR cp.delivery_address_id = ${query.deliveryAddressId}::int)
            AND b.from_qty ${sql.literal(above ? ">" : "<=")} ${at}
            AND p.price > 0
            ${foreign === null ? sql`` : sql`AND cp.currency_code IN (${foreign}, 'CAD')`}
          ORDER BY cp.delivery_address_id IS NULL,
                   ${own === null ? sql`` : sql`cp.currency_code <> ${own},`}
                   b.from_qty ${sql.literal(above ? "" : "DESC")}, cp.id
          LIMIT 1
        `.pipe(readPriced);
    };
    const bandPrice = Effect.fn("OrderPricing.bandPrice")(function* (
      query: PriceQuery,
      per: number,
      at: number,
      which: BandMatch = "at",
    ) {
      if (query.partId === null) return null;
      const [row] = yield* band(query, at, which);
      return pricedFrom(row, "band", per, query);
    });

    /**
     * It comes before any break: those prices were agreed in that currency, so a Canadian break
     * converted today never undercuts them.
     */
    const ownListPrice = Effect.fn("OrderPricing.ownListPrice")(function* (
      query: PriceQuery,
      per: number,
      at: number,
    ) {
      if (!isForeign(query.currency) || query.partId === null) return null;
      const [own] = yield* band(query, at, "at");
      return own?.currencyCode === query.currency.code ? pricedFrom(own, "band", per, query) : null;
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
     * The break below, else the nearest break or band above. An item with no break takes its first
     * order's price: with one, that would put what one order paid on every other quantity. With
     * `quotedOnly` only that last one.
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

    /**
     * The break quoted for exactly the quantity, else the customer's band (the delivery address's
     * list first), else the `nearest`. Null only when the item has no price; $0 counts as none. The
     * line's own quantity prices it when cheaper: sharing the order never costs a line its own
     * break.
     */
    const price = Effect.fn("OrderPricing.price")(function* (query: PriceQuery) {
      const per = yield* perValue(query.priceUnitCode);
      const quantities = quantitiesOf(query);
      const priced = yield* Effect.forEach(
        quantities,
        Effect.fnUntraced(function* (at) {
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

    /**
     * `price` as `proposed`, and every price on file that covers the quantity; below the first
     * break, that one and the first order's price too.
     */
    const options = Effect.fn("OrderPricing.options")(function* (query: PriceQuery) {
      const per = yield* perValue(query.priceUnitCode);
      const quantities = quantitiesOf(query);
      const [priced, started] = yield* atOnce([
        Effect.forEach(
          quantities,
          (at) =>
            atOnce([
              bandPrice(query, per, at),
              breakPrice(query, per, at, "atOrBelow"),
              ownListPrice(query, per, at),
            ]).pipe(
              Effect.map(([fromBand, fromBreak, own]) => ({
                proposed: own ?? (fromBreak?.row.fromQuantity === at ? fromBreak : fromBand),
                options: [fromBreak, fromBand].filter((o) => o !== null),
              })),
            ),
          { concurrency: "unbounded" },
        ),
        bandPrice(query, per, quantities[0]!, "started"),
      ]);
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

    /** Marked with the break or band it is the same as, else as typed by hand. */
    const given = Effect.fn("OrderPricing.given")(function* (query: PriceQuery, price: number) {
      const { proposed, options: onFile } = yield* options(query);
      const same = [proposed, ...onFile].find((o) => o !== null && samePrice(o.price, price));
      if (!same) return manualPrice(price);
      const { source, increaseId, beforePrice, toCome } = same;
      return { price, source, increaseId, beforePrice, toCome, row: null } satisfies LinePricing;
    });

    const closestTo = (quantity: number) =>
      sql`(quantity <= ${quantity}) DESC,
          CASE WHEN quantity <= ${quantity} THEN -quantity ELSE quantity END`;

    /** The break a quantity falls in, its minimum in the sale's currency. Null when it has none. */
    const minimum = (specVersionId: number, quantity: number, currency: SaleCurrency) =>
      sql`
          SELECT quantity::float8 AS quantity, min_order_value::float8 AS "minOrderValue"
          FROM spec_qty_breaks WHERE spec_version_id = ${specVersionId}
          ORDER BY ${closestTo(quantity)} LIMIT 1
        `.pipe(
        readMinimums,
        Effect.map(([row]) =>
          !row || row.minOrderValue === null
            ? null
            : {
                breakQuantity: row.quantity,
                minOrderValue: amountIn(row.minOrderValue, currency),
              },
        ),
      );

    /** With `orderQuantity`, what that many comes to; a lot price is the line's quantity's. */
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
        numberOf,
        Effect.map((worth) => worth ?? 0),
      );

    /**
     * Returns the minimum and who accepted it, to keep on the line; null when the line meets it.
     */
    const checkMinimum = Effect.fn("OrderPricing.checkMinimum")(function* (line: {
      readonly specVersionId: number | null;
      readonly quantity: number;
      readonly orderQuantity?: number;
      readonly price: number;
      readonly priceUnitCode: string;
      readonly currency: SaleCurrency;
      readonly accept: boolean;
    }) {
      if (line.specVersionId === null) return null;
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

    const acceptedMinimum = (line: Omit<Parameters<typeof checkMinimum>[0], "accept">) =>
      checkMinimum({ ...line, accept: true }).pipe(
        Effect.catchTag("BelowMinimumOrderValue", Effect.die),
      );

    /** In Canadian dollars. Null when the spec has no costed break. */
    const cost = (specVersionId: number, quantity: number) =>
      sql`
          SELECT (total_cost_per_1000 / 1000)::float8 AS value FROM spec_qty_breaks
          WHERE spec_version_id = ${specVersionId} AND total_cost_per_1000 IS NOT NULL
          ORDER BY ${closestTo(quantity)} LIMIT 1
        `.pipe(numberOf);

    /** A price on file keeps its own figure, so converting back loses nothing. */
    const piecePrice = Effect.fn("OrderPricing.piecePrice")(function* (
      pricing: LinePricing,
      priceUnitCode: string,
      quantity: number,
    ) {
      if (pricing.row !== null) return pricing.row.price;
      return toPiecePrice(pricing.price, yield* perValue(priceUnitCode), quantity);
    });

    return {
      price,
      options,
      given,
      minimum,
      checkMinimum,
      acceptedMinimum,
      value,
      piecePrice,
      cost,
    };
  }),
}) {
  static readonly layer = Layer.effect(OrderPricing, OrderPricing.make);
}
