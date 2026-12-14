import {
  CustomerSales,
  InvoiceMonth,
  InvoiceQueue,
  type InvoiceRegisterSummary,
  InvoiceSummary,
  type InvoiceSummaryInput,
  InvoiceTypeMonth,
  type IsoDate,
  LateOrder,
  OrderBookSummary,
  OrderMonth,
  type SummaryInput,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * Value of a sales order line `l`, as `SalesOrderRepo` works it out (the `priced_value`
 * rule the invoice uses).
 */
const LINE_VALUE = `round(priced_value(l.quantity, l.price, l.price_unit_code), 2)`;

/** How many late orders `orderBookSummary` names. */
const LATE_ORDERS_LISTED = 5;

/** "YYYY-MM" of the month `offset` months from the month of `date`. */
export const monthOf = (date: string, offset = 0): string => {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7)) - 1 + offset;
  const y = year + Math.floor(month / 12);
  const m = ((month % 12) + 12) % 12;
  return `${String(y).padStart(4, "0")}-${String(m + 1).padStart(2, "0")}`;
};

/** The months a summary covers, oldest first, ending with the month of `asOf`. */
const monthsTo = (asOf: string, months: number) =>
  Array.from({ length: months }, (_, i) => monthOf(asOf, i - (months - 1)));

const firstDay = (month: string) => `${month}-01` as IsoDate;

const decodeOrderBook = Schema.decodeUnknownEffect(
  Schema.Struct({
    months: Schema.Array(OrderMonth),
    open: OrderBookSummary.fields.open,
    lateCount: Schema.Int,
    lateOldest: Schema.Array(LateOrder),
    dueThisWeek: Schema.Int,
    overdueLines: OrderBookSummary.fields.overdueLines,
  }),
);

const decodeInvoiceSummary = Schema.decodeUnknownEffect(
  Schema.Struct({
    months: Schema.Array(InvoiceMonth),
    lastMonthToDate: Schema.Number,
    toIssue: InvoiceQueue,
    awaitingPosting: InvoiceQueue,
    thisMonthByType: Schema.Array(InvoiceTypeMonth),
    topCustomers: Schema.Array(CustomerSales),
  }),
);

const decodeInvoices = Schema.decodeUnknownEffect(Schema.Array(InvoiceSummary));

/** Fills the months with no rows with zeros, oldest first. */
const everyMonth = <A extends { readonly month: string }>(
  keys: ReadonlyArray<string>,
  rows: ReadonlyArray<A>,
  empty: (month: string) => A,
): ReadonlyArray<A> => {
  const byMonth = new Map(rows.map((row) => [row.month, row]));
  return keys.map((month) => byMonth.get(month) ?? empty(month));
};

/**
 * The figures the overview screens show, each in one statement, so a screen asks once
 * instead of listing every order or invoice and adding them up in the browser.
 */
export class SummaryRepo extends Context.Service<
  SummaryRepo,
  {
    readonly orderBook: (input: SummaryInput) => Effect.Effect<OrderBookSummary>;
    readonly invoices: (input: InvoiceSummaryInput) => Effect.Effect<InvoiceRegisterSummary>;
    readonly invoiceRegister: (from: IsoDate) => Effect.Effect<ReadonlyArray<InvoiceSummary>>;
  }
>()("rl-one/SummaryRepo") {
  static readonly layer = Layer.effect(
    SummaryRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const lineValue = sql.literal(LINE_VALUE);

      const orderBook = Effect.fn("SummaryRepo.orderBook")(function* (input: SummaryInput) {
        const keys = monthsTo(input.asOf, input.months);
        const start = firstDay(keys[0] ?? monthOf(input.asOf));
        const asOf = input.asOf;
        const rows = yield* sql`
          WITH orders AS (
            SELECT so.order_no, so.customer_code, c.name AS customer_name, so.order_date,
                   so.status,
                   coalesce(sum(${lineValue}) FILTER (WHERE l.status <> 'cancelled'), 0)::float8
                     AS order_value,
                   coalesce(sum(CASE WHEN l.quantity > 0
                                     THEN ${lineValue}
                                          * greatest(l.quantity - l.despatched_qty, 0) / l.quantity
                                     ELSE 0 END) FILTER (WHERE l.status = 'open'), 0)::float8
                     AS outstanding,
                   min(l.due_on) FILTER (WHERE l.status = 'open') AS next_due
            FROM sales_orders so
            JOIN customers c ON c.code = so.customer_code
            LEFT JOIN sales_order_lines l ON l.order_no = so.order_no
            WHERE so.status = 'open'
               OR (so.order_date >= ${start}::date AND so.order_date <= ${asOf}::date)
            GROUP BY so.order_no, c.name
          )
          SELECT
            (SELECT coalesce(json_agg(m ORDER BY m.month), '[]'::json) FROM (
               SELECT to_char(order_date, 'YYYY-MM') AS month, count(*)::int AS orders,
                      coalesce(sum(order_value) FILTER (WHERE status <> 'cancelled'), 0)::float8
                        AS "intakeValue"
               FROM orders
               WHERE order_date >= ${start}::date AND order_date <= ${asOf}::date
               GROUP BY 1
             ) m) AS months,
            (SELECT json_build_object(
                      'count', count(*)::int,
                      'outstandingValue', coalesce(sum(outstanding), 0)::float8,
                      'customers', count(DISTINCT customer_code)::int)
             FROM orders WHERE status = 'open') AS open,
            (SELECT count(*)::int FROM orders WHERE status = 'open' AND next_due < ${asOf}::date)
              AS "lateCount",
            (SELECT coalesce(json_agg(x), '[]'::json) FROM (
               SELECT order_no AS "orderNo", customer_code AS "customerCode",
                      customer_name AS "customerName", next_due::text AS "nextDueOn",
                      outstanding AS "outstandingValue"
               FROM orders
               WHERE status = 'open' AND next_due < ${asOf}::date
               ORDER BY next_due, order_no
               LIMIT ${LATE_ORDERS_LISTED}
             ) x) AS "lateOldest",
            (SELECT count(*)::int FROM orders
             WHERE status = 'open' AND next_due >= ${asOf}::date
               AND next_due <= ${asOf}::date + 7) AS "dueThisWeek",
            (SELECT json_build_object(
                      'count', count(*)::int,
                      'value', coalesce(sum(${lineValue} * (l.quantity - l.despatched_qty)
                                            / l.quantity), 0)::float8)
             FROM sales_order_lines l
             WHERE l.status = 'open' AND l.quantity > l.despatched_qty
               AND l.due_on < ${asOf}::date) AS "overdueLines"
        `.pipe(Effect.orDie);
        const row = yield* decodeOrderBook(rows[0]).pipe(Effect.orDie);
        return {
          months: everyMonth(
            keys,
            row.months,
            (month): OrderMonth => ({ month, orders: 0, intakeValue: 0 }),
          ),
          open: row.open,
          late: { count: row.lateCount, oldest: row.lateOldest },
          dueThisWeek: row.dueThisWeek,
          overdueLines: row.overdueLines,
        };
      });

      const invoices = Effect.fn("SummaryRepo.invoices")(function* (input: InvoiceSummaryInput) {
        const keys = monthsTo(input.asOf, input.months);
        const asOf = input.asOf;
        const start = firstDay(keys[0] ?? monthOf(asOf));
        const thisMonth = firstDay(monthOf(asOf));
        const lastMonth = firstDay(monthOf(asOf, -1));
        const nextMonth = firstDay(monthOf(asOf, 1));
        const dayOfMonth = Number(asOf.slice(8, 10));
        const rows = yield* sql`
          WITH docs AS (
            SELECT i.type, i.status, i.customer_code, c.name AS customer_name, i.invoice_date,
                   i.goods_total::float8 AS goods, i.tax_total::float8 AS tax,
                   i.total::float8 AS total,
                   CASE WHEN i.type = 'credit_note' THEN -1 ELSE 1 END AS sign
            FROM invoices i
            JOIN customers c ON c.code = i.customer_code
            WHERE i.status <> 'void'
              AND (i.status IN ('pending', 'issued')
                   OR (i.invoice_date >= ${start}::date AND i.invoice_date < ${nextMonth}::date))
          ),
          window_docs AS (
            SELECT * FROM docs
            WHERE invoice_date >= ${start}::date AND invoice_date < ${nextMonth}::date
          )
          SELECT
            (SELECT coalesce(json_agg(m ORDER BY m.month), '[]'::json) FROM (
               SELECT to_char(invoice_date, 'YYYY-MM') AS month,
                      coalesce(sum(goods) FILTER (WHERE sign > 0), 0)::float8 AS invoiced,
                      coalesce(sum(goods) FILTER (WHERE sign < 0), 0)::float8 AS credited
               FROM window_docs GROUP BY 1
             ) m) AS months,
            (SELECT coalesce(sum(sign * goods), 0)::float8 FROM docs
             WHERE invoice_date >= ${lastMonth}::date AND invoice_date < ${thisMonth}::date
               AND extract(day FROM invoice_date) <= ${dayOfMonth}) AS "lastMonthToDate",
            (SELECT json_build_object(
                      'count', count(*)::int,
                      'total', coalesce(sum(sign * total), 0)::float8,
                      'oldestDays', max(${asOf}::date - invoice_date))
             FROM docs WHERE status = 'pending') AS "toIssue",
            (SELECT json_build_object(
                      'count', count(*)::int,
                      'total', coalesce(sum(sign * total), 0)::float8,
                      'oldestDays', max(${asOf}::date - invoice_date))
             FROM docs WHERE status = 'issued') AS "awaitingPosting",
            (SELECT coalesce(json_agg(t ORDER BY t.type), '[]'::json) FROM (
               SELECT type, count(*)::int AS count, sum(goods)::float8 AS goods,
                      sum(tax)::float8 AS tax
               FROM docs
               WHERE invoice_date >= ${thisMonth}::date AND invoice_date < ${nextMonth}::date
               GROUP BY type
             ) t) AS "thisMonthByType",
            (SELECT coalesce(json_agg(x), '[]'::json) FROM (
               SELECT customer_code AS "customerCode", customer_name AS "customerName",
                      sum(sign * goods)::float8 AS "netGoods"
               FROM window_docs
               GROUP BY customer_code, customer_name
               HAVING sum(sign * goods) > 0
               ORDER BY sum(sign * goods) DESC, customer_code
               LIMIT ${input.topCustomers}
             ) x) AS "topCustomers"
        `.pipe(Effect.orDie);
        const row = yield* decodeInvoiceSummary(rows[0]).pipe(Effect.orDie);
        return {
          ...row,
          months: everyMonth(
            keys,
            row.months,
            (month): InvoiceMonth => ({ month, invoiced: 0, credited: 0 }),
          ),
        };
      });

      // The columns of `InvoiceStore`'s summaries, so the register matches `listInvoices`.
      const invoiceRegister = (from: IsoDate) =>
        sql`
          SELECT i.invoice_no AS "invoiceNo", i.type, i.status,
                 i.customer_code AS "customerCode", c.name AS "customerName",
                 i.invoice_date::text AS "invoiceDate", i.despatch_no AS "despatchNo",
                 i.sales_order_no AS "salesOrderNo", ci.invoice_no AS "creditedInvoiceNo",
                 i.customer_po AS "customerPo", i.currency_code AS "currencyCode",
                 i.goods_total::float8 AS "goodsTotal", i.tax_total::float8 AS "taxTotal",
                 i.total::float8 AS total, i.issued_at AS "issuedAt", i.posted_at AS "postedAt",
                 i.posting_ref AS "postingRef", i.created_at AS "createdAt"
          FROM invoices i
          JOIN customers c ON c.code = i.customer_code
          LEFT JOIN invoices ci ON ci.id = i.credited_invoice_id
          WHERE i.invoice_date >= ${from}::date OR i.status IN ('pending', 'issued')
          ORDER BY i.invoice_date DESC, i.created_at DESC, i.invoice_no DESC
        `.pipe(
          Effect.flatMap(decodeInvoices),
          Effect.orDie,
          Effect.withSpan("SummaryRepo.invoiceRegister"),
        );

      return SummaryRepo.of({ orderBook, invoices, invoiceRegister });
    }),
  );
}
