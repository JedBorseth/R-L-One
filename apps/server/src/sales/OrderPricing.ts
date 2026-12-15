import { BelowMinimumOrderValue, type CurrentUser, type PriceSource } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";

/** A price as it stood on a date (`price_on`), and the price row it came from. */
const PricedRow = Schema.Struct({
  price: Schema.Number,
  increaseId: Schema.NullOr(Schema.Int),
  increaseName: Schema.NullOr(Schema.String),
  beforePrice: Schema.NullOr(Schema.Number),
  /** The break's or band's price today. */
  current: Schema.Number,
  /** Break: spec version id and seq. Band: customer price id and from qty. */
  key: Schema.Int,
  sub: Schema.Int,
  /** The break's quantity, or where the band starts. */
  fromQuantity: Schema.Number,
  /** A deliver-to band's delivery address. */
  addressId: Schema.NullOr(Schema.Int),
  addressNumber: Schema.NullOr(Schema.Int),
  addressName: Schema.NullOr(Schema.String),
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
  /** The break or band it came from; null for a typed price. */
  readonly row: PricedRow | null;
}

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
  row: null,
});

export const pricedFrom = (row: PricedRow, source: "break" | "band"): PriceOnFile => ({
  price: row.price,
  source,
  increaseId: row.increaseId,
  beforePrice: row.increaseId === null ? null : row.beforePrice,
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
  /** The order's or invoice's date; null for today. */
  readonly asOf: string | null;
  readonly deliveryAddressId: number | null;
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
     * the default list (go-live questionnaire Q2 and S6, 2026-12-14). Null when neither
     * prices the quantity.
     */
    readonly price: (query: PriceQuery) => Effect.Effect<PriceOnFile | null>;
    /**
     * `price` as `proposed`, and every price on file that covers the quantity: the customer's
     * band, and the highest break at or below it (offered, never proposed unless exact).
     */
    readonly options: (query: PriceQuery) => Effect.Effect<{
      readonly proposed: PriceOnFile | null;
      readonly options: ReadonlyArray<PriceOnFile>;
    }>;
    /**
     * The minimum order value of the break a quantity falls in: the highest at or below it,
     * else the smallest (go-live questionnaire Q6). Null when that break has none.
     */
    readonly minimum: (
      specVersionId: number,
      quantity: number,
    ) => Effect.Effect<{ readonly breakQuantity: number; readonly minOrderValue: number } | null>;
    /**
     * Refuses a line worth less than the minimum order value, unless `accept`; then returns
     * the minimum and who accepted it, to keep on the line. Null when the line meets it.
     */
    readonly checkMinimum: (line: {
      readonly specVersionId: number;
      readonly quantity: number;
      readonly price: number;
      readonly priceUnitCode: string;
      readonly accept: boolean;
    }) => Effect.Effect<AcceptedMinimum | null, BelowMinimumOrderValue, CurrentUser>;
    /** The line's value, to the cent (`priced_value`). */
    readonly value: (
      quantity: number,
      price: number,
      priceUnitCode: string,
    ) => Effect.Effect<number>;
    /** Cost per each from the matching or nearest lower quantity break; 0 if unknown. */
    readonly cost: (specVersionId: number, quantity: number) => Effect.Effect<number>;
  }
>()("rl-one/sales/OrderPricing") {
  static readonly layer = Layer.effect(
    OrderPricing,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const first = (rows: ReadonlyArray<PricedRow>) => rows[0] ?? null;

      const breakAt = (
        specVersionId: number,
        quantity: number,
        asOf: string | null,
        exact: boolean,
      ) =>
        sql`
          SELECT p.price::float8 AS price, p.increase_id AS "increaseId",
                 (SELECT name FROM price_increases WHERE id = p.increase_id) AS "increaseName",
                 p.before_price::float8 AS "beforePrice", b.price_each::float8 AS current,
                 b.spec_version_id AS key, b.seq AS sub, b.quantity::float8 AS "fromQuantity",
                 NULL::int AS "addressId", NULL::int AS "addressNumber", NULL AS "addressName"
          FROM spec_qty_breaks b
          CROSS JOIN LATERAL price_on('spec_break', b.spec_version_id, b.seq, b.price_each,
                                      coalesce(${asOf}::date, current_date)) p
          WHERE b.spec_version_id = ${specVersionId} AND b.price_each IS NOT NULL
            AND ${exact ? sql`b.quantity = ${quantity}` : sql`b.quantity <= ${quantity}`}
          ORDER BY b.quantity DESC, b.seq LIMIT 1
        `.pipe(Effect.flatMap(decodePriced), Effect.map(first), Effect.orDie);

      const band = (query: PriceQuery & { readonly partId: number }) =>
        sql`
          SELECT p.price::float8 AS price, p.increase_id AS "increaseId",
                 (SELECT name FROM price_increases WHERE id = p.increase_id) AS "increaseName",
                 p.before_price::float8 AS "beforePrice", b.price_each::float8 AS current,
                 cp.id AS key, b.from_qty AS sub, b.from_qty::float8 AS "fromQuantity",
                 da.id AS "addressId", da.number AS "addressNumber", da.name AS "addressName"
          FROM customer_prices cp
          JOIN customer_price_bands b ON b.customer_price_id = cp.id
          LEFT JOIN delivery_addresses da ON da.id = cp.delivery_address_id
          CROSS JOIN LATERAL price_on('customer_band', cp.id, b.from_qty, b.price_each,
                                      coalesce(${query.asOf}::date, current_date)) p
          WHERE cp.customer_code = ${query.customerCode} AND cp.part_id = ${query.partId}
            AND cp.live
            AND (cp.delivery_address_id IS NULL
                 OR cp.delivery_address_id = ${query.deliveryAddressId}::int)
            AND b.from_qty <= ${query.quantity}
          ORDER BY cp.delivery_address_id IS NULL, b.from_qty DESC, cp.id LIMIT 1
        `.pipe(Effect.flatMap(decodePriced), Effect.map(first), Effect.orDie);

      const bandPrice = (query: PriceQuery) =>
        query.partId === null
          ? Effect.succeed(null)
          : band({ ...query, partId: query.partId }).pipe(
              Effect.map((row) => row && pricedFrom(row, "band")),
            );
      const breakPrice = (query: PriceQuery, exact: boolean) =>
        query.specVersionId === null
          ? Effect.succeed(null)
          : breakAt(query.specVersionId, query.quantity, query.asOf, exact).pipe(
              Effect.map((row) => row && pricedFrom(row, "break")),
            );

      const price = Effect.fn("OrderPricing.price")(function* (query: PriceQuery) {
        return (yield* breakPrice(query, true)) ?? (yield* bandPrice(query));
      });

      const options = Effect.fn("OrderPricing.options")(function* (query: PriceQuery) {
        const fromBand = yield* bandPrice(query);
        const fromBreak = yield* breakPrice(query, false);
        const exact = fromBreak?.row.fromQuantity === query.quantity;
        return {
          proposed: exact ? fromBreak : fromBand,
          options: [fromBreak, fromBand].filter((o) => o !== null),
        };
      });

      const minimum = (specVersionId: number, quantity: number) =>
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
              : { breakQuantity: row.quantity, minOrderValue: row.minOrderValue },
          ),
          Effect.orDie,
        );

      const value = (quantity: number, price: number, priceUnitCode: string) =>
        sql`
          SELECT round(priced_value(${quantity}::numeric, ${price}::numeric, ${priceUnitCode}), 2)::float8 AS value
        `.pipe(
          Effect.flatMap(decodeNumbers),
          Effect.map((rows) => rows[0]?.value ?? 0),
          Effect.orDie,
        );

      const checkMinimum = Effect.fn("OrderPricing.checkMinimum")(function* (line: {
        readonly specVersionId: number;
        readonly quantity: number;
        readonly price: number;
        readonly priceUnitCode: string;
        readonly accept: boolean;
      }) {
        const found = yield* minimum(line.specVersionId, line.quantity);
        if (!found) return null;
        const lineValue = yield* value(line.quantity, line.price, line.priceUnitCode);
        if (lineValue >= found.minOrderValue) return null;
        if (!line.accept) {
          return yield* new BelowMinimumOrderValue({
            breakQuantity: found.breakQuantity,
            minOrderValue: found.minOrderValue,
            lineValue,
            message: `the line is worth ${lineValue.toFixed(2)}, below the ${found.minOrderValue.toFixed(2)} minimum order value of the ${found.breakQuantity} break`,
          });
        }
        return { minOrderValue: found.minOrderValue, acceptedBy: yield* actorId };
      });

      const cost = (specVersionId: number, quantity: number) =>
        sql`
          SELECT (total_cost_per_1000 / 1000)::float8 AS value FROM spec_qty_breaks
          WHERE spec_version_id = ${specVersionId} AND quantity <= ${quantity}
          ORDER BY quantity DESC LIMIT 1
        `.pipe(
          Effect.flatMap(decodeNumbers),
          Effect.map((rows) => rows[0]?.value ?? 0),
          Effect.orDie,
        );

      return OrderPricing.of({ price, options, minimum, checkMinimum, value, cost });
    }),
  );
}
