import { businessDate, IncreaseSince, LastOrder } from "@rl-one/domain";
import { roundUnitPrice } from "@rl-one/domain/quoting";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { rowAs, rowsAs } from "../shared/rows.ts";

const Increases = Schema.Array(IncreaseSince);
export const readIncreases = rowAs(Schema.Struct({ increases: Increases }));

/**
 * A customer's price increases in effect by `upTo` (default today), oldest first, as a JSON column:
 * every approved customer increase, record-only ones included, at that customer's %. Undo puts an
 * increase back to draft, so an undone one never counts.
 */
export const increasesOf = (
  sql: SqlClient.SqlClient,
  customer: Statement.Fragment | string,
  upTo: string = businessDate(),
) => sql`
  coalesce((SELECT json_agg(x ORDER BY x."effectiveDate", x.id) FROM (
    SELECT pi.id, pi.name, pi.effective_date::text AS "effectiveDate", pc.pct::float8 AS pct
    FROM price_increases pi
    JOIN price_increase_customers pc ON pc.increase_id = pi.id
    WHERE pi.kind = 'customer' AND pi.status = 'applied'
      AND pc.customer_code = ${customer} AND pc.pct <> 0
      AND pi.effective_date <= ${upTo}::date) x), '[]'::json)`;

/** Those that took effect after `after`, compounded (rl-erp's `incForQuote`); null for none. */
export const compoundedSince = (increases: typeof Increases.Type, after: string) => {
  const since = increases.filter((i) => i.effectiveDate > after);
  const factor = since.reduce((f, i) => f * (1 + i.pct / 100), 1);
  return Math.abs(factor - 1) < 1e-9 ? null : { factor, pct: (factor - 1) * 100, increases: since };
};

export const customerIncreasesSince = (
  sql: SqlClient.SqlClient,
  customerCode: string,
  after: string,
) =>
  sql`SELECT ${increasesOf(sql, customerCode)} AS increases`.pipe(
    readIncreases,
    Effect.map(({ increases }) => compoundedSince(increases, after)),
    Effect.withSpan("customerIncreasesSince"),
  );

const LastLineRow = Schema.Struct({
  customerCode: Schema.String,
  orderNo: Schema.Int,
  lineNo: Schema.Int,
  orderDate: Schema.String,
  versionNo: Schema.Int,
  quantity: Schema.Number,
  priceUnitCode: Schema.String,
  price: Schema.Number,
  currencyCode: Schema.String,
  exchangeRate: Schema.NullOr(Schema.Number),
  increases: Increases,
});
const readLastLines = rowsAs(LastLineRow);

/**
 * The spec's customer's last order of it, any version, dated on or before `asOf` (default
 * today), with the customer's increases since (docs/sales.md, "The last order and the
 * increases since"). Cancelled lines do not count; orders the spec's customer did not place
 * (before the spec was moved to them) neither. Null when they have never ordered it. For a
 * stock item, which any customer orders, `customerCode` names whose last order.
 */
export const lastOrderOf = Effect.fn("lastOrderOf")(function* (
  sql: SqlClient.SqlClient,
  specNo: string,
  asOf?: string,
  customerCode?: string,
) {
  const upTo = asOf ?? businessDate();
  const [line] = yield* sql`
    SELECT so.customer_code AS "customerCode", l.order_no AS "orderNo", l.line_no AS "lineNo",
           so.order_date::text AS "orderDate", v.version_no AS "versionNo",
           l.quantity::float8 AS quantity, l.price_unit_code AS "priceUnitCode",
           l.price::float8 AS price, so.currency_code AS "currencyCode",
           so.exchange_rate::float8 AS "exchangeRate",
           ${increasesOf(sql, sql`so.customer_code`, upTo)} AS increases
    FROM specs s
    JOIN spec_versions v ON v.spec_id = s.id
    JOIN parts p ON p.spec_version_id = v.id
    JOIN sales_order_lines l ON l.part_id = p.id
    JOIN sales_orders so ON so.order_no = l.order_no
    WHERE s.item_no = ${specNo}
      AND so.customer_code = coalesce(${customerCode ?? null}::text, s.customer_code)
      AND l.status <> 'cancelled' AND so.order_date <= ${upTo}::date
    ORDER BY so.order_date DESC, l.order_no DESC, l.line_no DESC
    LIMIT 1
  `.pipe(readLastLines);
  if (!line) return null;
  const since = compoundedSince(line.increases, line.orderDate);
  return new LastOrder({
    orderNo: line.orderNo,
    lineNo: line.lineNo,
    orderDate: line.orderDate as LastOrder["orderDate"],
    versionNo: line.versionNo,
    quantity: line.quantity,
    priceUnitCode: line.priceUnitCode,
    price: line.price,
    currencyCode: line.currencyCode,
    exchangeRate: line.exchangeRate,
    increasesSince: since?.increases ?? [],
    increasePct: since?.pct ?? 0,
    priceWithIncreases: since === null ? null : roundUnitPrice(line.price * since.factor),
  });
});

/** A last order without its prices or increases, for callers without `prices.view`. */
export const redactLastOrder = (lastOrder: LastOrder | null): LastOrder | null =>
  lastOrder === null
    ? null
    : new LastOrder({
        ...lastOrder,
        price: null,
        increasesSince: [],
        increasePct: 0,
        priceWithIncreases: null,
      });
