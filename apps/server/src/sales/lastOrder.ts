import { businessDate, IncreaseSince, LastOrder } from "@rl-one/domain";
import { roundUnitPrice } from "@rl-one/domain/quoting";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

const decodeIncreases = Schema.decodeUnknownEffect(Schema.Array(IncreaseSince));

/**
 * The customer's price increases that took effect after `after` and on or before `upTo`
 * (default today), compounded in date order (rl-erp's `incForQuote`): every approved customer
 * increase for that customer, record-only ones included, at that customer's %. Undo puts an
 * increase back to draft, so an undone one never counts. Null when there is none.
 */
export const customerIncreasesSince = Effect.fn("customerIncreasesSince")(function* (
  sql: SqlClient.SqlClient,
  customerCode: string,
  after: string,
  upTo?: string,
) {
  const rows = yield* sql`
    SELECT pi.id, pi.name, pi.effective_date::text AS "effectiveDate", pc.pct::float8 AS pct
    FROM price_increases pi
    JOIN price_increase_customers pc ON pc.increase_id = pi.id
    WHERE pi.kind = 'customer' AND pi.status = 'applied'
      AND pc.customer_code = ${customerCode} AND pc.pct <> 0
      AND pi.effective_date > ${after}::date
      AND pi.effective_date <= ${upTo ?? businessDate()}::date
    ORDER BY pi.effective_date, pi.id
  `.pipe(Effect.flatMap(decodeIncreases), Effect.orDie);
  if (rows.length === 0) return null;
  const factor = rows.reduce((f, r) => f * (1 + r.pct / 100), 1);
  if (Math.abs(factor - 1) < 1e-9) return null;
  return { factor, pct: (factor - 1) * 100, increases: rows };
});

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
});
const decodeLastLines = Schema.decodeUnknownEffect(Schema.Array(LastLineRow));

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
           so.exchange_rate::float8 AS "exchangeRate"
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
  `.pipe(Effect.flatMap(decodeLastLines), Effect.orDie);
  if (!line) return null;
  const since = yield* customerIncreasesSince(sql, line.customerCode, line.orderDate, upTo);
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
