import {
  CustomerSales,
  DASHBOARD_LATE_LISTED,
  DASHBOARD_LOAD_DAYS,
  type DashboardSummary,
  type DashboardSummaryInput,
  InvoiceMonth,
  InvoiceQueue,
  type InvoiceRegisterSummary,
  type InvoiceSummary,
  type InvoiceSummaryInput,
  InvoiceTypeMonth,
  type IsoDate,
  LateJob,
  LateOrder,
  LateOrderLine,
  OrderBookSummary,
  OrderMonth,
  OrdersTaken,
  type SummaryInput,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import {
  CHANGED_SINCE_EXPORT,
  SUMMARY_COLUMNS as INVOICE_SUMMARY_COLUMNS,
  SUMMARY_FROM as INVOICE_SUMMARY_FROM,
  StoredSummary,
} from "../invoicing/InvoiceStore.ts";
import { addDays, weekday } from "../production/Calendar.ts";
import { shippedOut } from "../production/shippedOut.ts";
import { JOB_NEEDED_BY, nextDueOn, outstandingDeliveries } from "../sales/deliveries.ts";
import { orderTaken } from "../sales/orderTaken.ts";
import { OUTSTANDING_VALUE, VALUE_TO_SHIP } from "../shared/LineValue.ts";
import { sameDaysLastMonth } from "../shared/sameDays.ts";

/**
 * Value of a sales order line `l`, as `SalesOrderRepo` works it out (the `priced_value`
 * rule the invoice uses).
 */
const LINE_VALUE = `round(priced_value(l.quantity, l.price, l.price_unit_code), 2)`;

/** When a line `l` is next due, and what it still owes by when: call-offs on their own dates. */
const NEXT_DUE = nextDueOn("l");
const DELIVERIES = outstandingDeliveries("l");

/** Item flags (Setup > Item flags) of a row's part, from its `spec_version_id`. */
const FLAG_IDS = `item_flag_ids((SELECT fv.spec_id FROM spec_versions fv WHERE fv.id = spec_version_id))`;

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
    lastMonthToDate: Schema.Int,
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

const decodeInvoices = Schema.decodeUnknownEffect(Schema.Array(StoredSummary));

const Taken = Schema.Struct({ count: Schema.Int, value: Schema.Number });
const decodeDashboard = Schema.decodeUnknownEffect(
  Schema.Struct({
    lateJobCount: Schema.Int,
    lateJobs: Schema.Array(LateJob),
    lateLineCount: Schema.Int,
    lateLineValue: Schema.Number,
    lateLines: Schema.Array(LateOrderLine),
    today: Taken,
    week: Taken,
    month: Taken,
    openBook: Schema.Struct({ orders: Schema.Int, lines: Schema.Int, value: Schema.Number }),
    inProgress: Schema.Int,
    open: Schema.Int,
    load: Schema.Array(Schema.Struct({ day: Schema.String, jobs: Schema.Int })),
  }),
);

/** The Monday of the week `date` falls in. */
export const weekStart = (date: IsoDate): IsoDate => addDays(date, -((weekday(date) + 6) % 7));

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
    readonly dashboard: (input: DashboardSummaryInput) => Effect.Effect<DashboardSummary>;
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
      /**
       * A document's money in Canadian dollars: × the rate it was entered at, for an order
       * (`so`) or invoice (`i`) in US dollars (docs/sales.md, "Orders in US dollars"). The
       * figures here add documents up, so one in another currency is never added as it is.
       */
      const toCad = (alias: "so" | "i") => sql.literal(`coalesce(${alias}.exchange_rate, 1)`);

      const dashboard = Effect.fn("SummaryRepo.dashboard")(function* (
        input: DashboardSummaryInput,
      ) {
        const asOf = input.asOf;
        const week = weekStart(asOf);
        const month = firstDay(monthOf(asOf));
        // Orders from the earlier of the two (a week can start in the previous month).
        const since = [week, month].sort()[0] ?? month;
        const loadEnd = addDays(asOf, DASHBOARD_LOAD_DAYS - 1);
        const rows = yield* sql`
          WITH outstanding_jobs AS (
            SELECT w.wo_no, w.status, w.part_id,
                   job_line_id(w.sales_order_line_id, w.split_from_wo_no) AS sales_order_line_id,
                   ${sql.literal(JOB_NEEDED_BY)} AS due_on,
                   coalesce((SELECT min(o.planned_on) FROM job_operations o
                             WHERE o.wo_no = w.wo_no AND o.completed_at IS NULL),
                            w.due_on) AS load_on,
                   ${sql.literal(shippedOut("w"))} AS shipped_out
            FROM works_orders w
            WHERE w.status IN ('open', 'in_progress')
          ),
          late_jobs AS (
            SELECT j.wo_no, j.status, j.due_on, p.part_no, c.name AS customer_name,
                   p.spec_version_id
            FROM outstanding_jobs j
            JOIN parts p ON p.id = j.part_id
            LEFT JOIN sales_order_lines sol ON sol.id = j.sales_order_line_id
            LEFT JOIN sales_orders so ON so.order_no = sol.order_no
            LEFT JOIN customers c ON c.code = coalesce(so.customer_code, p.customer_code)
            WHERE j.due_on < ${asOf}::date AND NOT j.shipped_out
          ),
          open_lines AS (
            SELECT l.order_no, l.line_no,
                   coalesce(nullif(l.customer_po, ''), so.customer_po, '') AS customer_po,
                   so.customer_code, c.name AS customer_name,
                   p.part_no, p.spec_version_id, d.due_on, d.late_qty,
                   ${sql.literal(VALUE_TO_SHIP("d.late_qty"))} * ${toCad("so")} AS late_value,
                   ${sql.literal(OUTSTANDING_VALUE())} * ${toCad("so")} AS outstanding_value
            FROM sales_order_lines l
            JOIN sales_orders so ON so.order_no = l.order_no
            JOIN customers c ON c.code = so.customer_code
            JOIN parts p ON p.id = l.part_id
            CROSS JOIN LATERAL (
              SELECT min(due_on) AS due_on,
                     coalesce(sum(quantity) FILTER (WHERE due_on < ${asOf}::date), 0) AS late_qty
              FROM (${sql.literal(DELIVERIES)}) owed
            ) d
            WHERE l.status = 'open' AND so.status = 'open' AND l.quantity > l.despatched_qty
          ),
          taken AS (
            SELECT so.order_date,
                   coalesce(sum(${lineValue} * ${toCad("so")})
                              FILTER (WHERE l.status <> 'cancelled'), 0)
                     AS value
            FROM sales_orders so
            LEFT JOIN sales_order_lines l ON l.order_no = so.order_no
            WHERE ${sql.literal(orderTaken())}
              AND so.order_date >= ${since}::date AND so.order_date <= ${asOf}::date
            GROUP BY so.order_no
          )
          SELECT
            (SELECT count(*)::int FROM late_jobs) AS "lateJobCount",
            (SELECT coalesce(json_agg(x), '[]'::json) FROM (
               SELECT wo_no AS "woNo", customer_name AS "customerName", part_no AS "partNo",
                      due_on::text AS "dueOn", status, ${sql.literal(FLAG_IDS)} AS "flagIds"
               FROM late_jobs ORDER BY due_on, wo_no LIMIT ${DASHBOARD_LATE_LISTED}
             ) x) AS "lateJobs",
            (SELECT count(*)::int FROM open_lines WHERE due_on < ${asOf}::date)
              AS "lateLineCount",
            (SELECT coalesce(sum(late_value), 0)::float8 FROM open_lines
             WHERE due_on < ${asOf}::date) AS "lateLineValue",
            (SELECT coalesce(json_agg(x), '[]'::json) FROM (
               SELECT order_no AS "orderNo", line_no AS "lineNo", customer_po AS "customerPo",
                      customer_code AS "customerCode", customer_name AS "customerName",
                      part_no AS "partNo", due_on::text AS "dueOn",
                      late_qty::float8 AS "outstandingQty",
                      round(late_value, 2)::float8 AS "outstandingValue",
                      ${sql.literal(FLAG_IDS)} AS "flagIds"
               FROM open_lines WHERE due_on < ${asOf}::date
               ORDER BY due_on, order_no, line_no LIMIT ${DASHBOARD_LATE_LISTED}
             ) x) AS "lateLines",
            (SELECT json_build_object('count', count(*)::int,
                                      'value', coalesce(sum(value), 0)::float8)
             FROM taken WHERE order_date = ${asOf}::date) AS today,
            (SELECT json_build_object('count', count(*)::int,
                                      'value', coalesce(sum(value), 0)::float8)
             FROM taken WHERE order_date >= ${week}::date) AS week,
            (SELECT json_build_object('count', count(*)::int,
                                      'value', coalesce(sum(value), 0)::float8)
             FROM taken WHERE order_date >= ${month}::date) AS month,
            (SELECT json_build_object('orders', count(DISTINCT order_no)::int,
                                      'lines', count(*)::int,
                                      'value', coalesce(sum(outstanding_value), 0)::float8)
             FROM open_lines) AS "openBook",
            (SELECT count(*)::int FROM outstanding_jobs WHERE status = 'in_progress')
              AS "inProgress",
            (SELECT count(*)::int FROM outstanding_jobs WHERE status = 'open') AS open,
            (SELECT coalesce(json_agg(x ORDER BY x.day), '[]'::json) FROM (
               SELECT load_on::text AS day, count(*)::int AS jobs
               FROM outstanding_jobs
               WHERE load_on >= ${asOf}::date AND load_on <= ${loadEnd}::date
               GROUP BY load_on
             ) x) AS load
        `.pipe(Effect.orDie);
        const row = yield* decodeDashboard(rows[0]).pipe(Effect.orDie);
        const loadByDay = new Map(row.load.map((d) => [d.day, d.jobs]));
        return {
          lateJobs: { count: row.lateJobCount, oldest: row.lateJobs },
          lateLines: { count: row.lateLineCount, value: row.lateLineValue, oldest: row.lateLines },
          ordersTaken: {
            today: OrdersTaken.make({ from: asOf, ...row.today }),
            week: OrdersTaken.make({ from: week, ...row.week }),
            month: OrdersTaken.make({ from: month, ...row.month }),
          },
          openBook: row.openBook,
          jobs: {
            inProgress: row.inProgress,
            open: row.open,
            load: Array.from({ length: DASHBOARD_LOAD_DAYS }, (_, i) => {
              const day = addDays(asOf, i);
              return { day, jobs: loadByDay.get(day) ?? 0 };
            }),
          },
        } satisfies DashboardSummary;
      });

      const orderBook = Effect.fn("SummaryRepo.orderBook")(function* (input: SummaryInput) {
        const keys = monthsTo(input.asOf, input.months);
        const start = firstDay(keys[0] ?? monthOf(input.asOf));
        const asOf = input.asOf;
        const rows = yield* sql`
          WITH orders AS (
            SELECT so.order_no, so.customer_po, so.customer_code, c.name AS customer_name, so.order_date,
                   so.status,
                   coalesce(sum(${lineValue} * ${toCad("so")})
                              FILTER (WHERE l.status <> 'cancelled'), 0)::float8
                     AS order_value,
                   coalesce(sum(${sql.literal(OUTSTANDING_VALUE())} * ${toCad("so")})
                              FILTER (WHERE l.status = 'open'), 0)::float8
                     AS outstanding,
                   min(CASE WHEN l.status = 'open' THEN ${sql.literal(NEXT_DUE)} END) AS next_due
            FROM sales_orders so
            JOIN customers c ON c.code = so.customer_code
            LEFT JOIN sales_order_lines l ON l.order_no = so.order_no
            WHERE so.status = 'open'
               OR (so.order_date >= ${start}::date AND so.order_date <= ${asOf}::date)
            GROUP BY so.order_no, c.name
          )
          SELECT
            (SELECT coalesce(json_agg(m ORDER BY m.month), '[]'::json) FROM (
               SELECT to_char(order_date, 'YYYY-MM') AS month,
                      (count(*) FILTER (WHERE ${sql.literal(orderTaken("orders"))}))::int AS orders,
                      coalesce(sum(order_value)
                                 FILTER (WHERE ${sql.literal(orderTaken("orders"))}), 0)::float8
                        AS "intakeValue"
               FROM orders
               WHERE order_date >= ${start}::date AND order_date <= ${asOf}::date
               GROUP BY 1
             ) m) AS months,
            (SELECT count(*)::int FROM sales_orders so
             WHERE ${sql.literal(orderTaken("so"))} AND ${sameDaysLastMonth(sql, "so.order_date", asOf)})
              AS "lastMonthToDate",
            (SELECT json_build_object(
                      'count', count(*)::int,
                      'outstandingValue', coalesce(sum(outstanding), 0)::float8,
                      'customers', count(DISTINCT customer_code)::int)
             FROM orders WHERE status = 'open') AS open,
            (SELECT count(*)::int FROM orders WHERE status = 'open' AND next_due < ${asOf}::date)
              AS "lateCount",
            (SELECT coalesce(json_agg(x), '[]'::json) FROM (
               SELECT order_no AS "orderNo", customer_po AS "customerPo", customer_code AS "customerCode",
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
                      'value', coalesce(sum(${sql.literal(VALUE_TO_SHIP("d.late_qty"))}
                                            * ${toCad("so")}), 0)::float8)
             FROM sales_order_lines l
             JOIN sales_orders so ON so.order_no = l.order_no
             CROSS JOIN LATERAL (
               SELECT sum(quantity) AS late_qty FROM (${sql.literal(DELIVERIES)}) owed
               WHERE due_on < ${asOf}::date
             ) d
             WHERE l.status = 'open' AND d.late_qty > 0) AS "overdueLines"
        `.pipe(Effect.orDie);
        const row = yield* decodeOrderBook(rows[0]).pipe(Effect.orDie);
        return {
          months: everyMonth(
            keys,
            row.months,
            (month): OrderMonth => ({ month, orders: 0, intakeValue: 0 }),
          ),
          lastMonthToDate: row.lastMonthToDate,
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
        const rows = yield* sql`
          WITH docs AS (
            SELECT i.type, i.status, i.customer_code, c.name AS customer_name, i.invoice_date,
                   (i.goods_total * ${toCad("i")})::float8 AS goods,
                   (i.tax_total * ${toCad("i")})::float8 AS tax,
                   (i.total * ${toCad("i")})::float8 AS total,
                   CASE WHEN i.type = 'credit_note' THEN -1 ELSE 1 END AS sign
            FROM invoices i
            JOIN customers c ON c.code = i.customer_code
            WHERE i.status <> 'void'
              AND (i.status IN ('pending', 'issued')
             OR ${sql.literal(CHANGED_SINCE_EXPORT)}
                   OR (i.invoice_date >= ${start}::date AND i.invoice_date <= ${asOf}::date))
          ),
          -- Issued or posted, as the finance reports count: one still to issue is no sale yet.
          window_docs AS (
            SELECT * FROM docs
            WHERE status <> 'pending' AND invoice_date >= ${start}::date AND invoice_date <= ${asOf}::date
          )
          SELECT
            (SELECT coalesce(json_agg(m ORDER BY m.month), '[]'::json) FROM (
               SELECT to_char(invoice_date, 'YYYY-MM') AS month,
                      coalesce(sum(goods) FILTER (WHERE sign > 0), 0)::float8 AS invoiced,
                      coalesce(sum(goods) FILTER (WHERE sign < 0), 0)::float8 AS credited
               FROM window_docs GROUP BY 1
             ) m) AS months,
            (SELECT coalesce(sum(sign * goods), 0)::float8 FROM docs
             WHERE status <> 'pending' AND ${sameDaysLastMonth(sql, "invoice_date", asOf)})
              AS "lastMonthToDate",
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
               WHERE status <> 'pending'
                 AND invoice_date >= ${thisMonth}::date AND invoice_date <= ${asOf}::date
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

      // `InvoiceStore`'s summary columns, so the register matches `listInvoices`.
      const invoiceRegister = (from: IsoDate) =>
        sql`
          SELECT ${sql.literal(INVOICE_SUMMARY_COLUMNS)}
          FROM ${sql.literal(INVOICE_SUMMARY_FROM)}
          WHERE i.invoice_date >= ${from}::date OR i.status IN ('pending', 'issued')
          ORDER BY i.invoice_date DESC, i.created_at DESC, i.invoice_no DESC
        `.pipe(
          Effect.flatMap(decodeInvoices),
          Effect.orDie,
          Effect.withSpan("SummaryRepo.invoiceRegister"),
        );

      return SummaryRepo.of({ dashboard, orderBook, invoices, invoiceRegister });
    }),
  );
}
