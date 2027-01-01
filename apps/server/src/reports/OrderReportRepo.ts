import {
  type IsoDate,
  ORDER_REPORT_LIMIT,
  type OrdersDueAnalysis,
  type OrdersDueInput,
  OutstandingOrderLine,
  type OutstandingOrdersInput,
  ordersDueBucketOf,
  ordersDueBuckets,
  PURCHASE_ORDER_REPORT_MAX_DAYS,
  type PurchaseOrderBookLine,
  type PurchaseOrderReportInput,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { daysBetween } from "../production/Calendar.ts";
import { stepDone } from "../production/stepSql.ts";
import { PurchasingRepo } from "../purchasing/PurchasingRepo.ts";
import { nextDueOn, outstandingDeliveries } from "../sales/deliveries.ts";
import { OUTSTANDING_VALUE, VALUE_TO_SHIP } from "../shared/LineValue.ts";

const decodeOutstanding = Schema.decodeUnknownEffect(Schema.Array(OutstandingOrderLine));

const DueRow = Schema.Struct({
  lineId: Schema.Int,
  orderNo: Schema.Int,
  lineNo: Schema.Int,
  customerCode: Schema.String,
  customerName: Schema.String,
  customerPo: Schema.String,
  partId: Schema.Int,
  partNo: Schema.String,
  description: Schema.String,
  callOffSeq: Schema.NullOr(Schema.Int),
  callOffReference: Schema.NullOr(Schema.String),
  dueOn: Schema.String,
  quantity: Schema.Number,
  value: Schema.Number,
  worksOrderNo: Schema.NullOr(Schema.Int),
  machineCode: Schema.NullOr(Schema.String),
  machineName: Schema.NullOr(Schema.String),
});
const decodeDue = Schema.decodeUnknownEffect(Schema.Array(DueRow));

const fail = (message: string) => Effect.fail(new ValidationFailed({ message }));

/** A range whose end is before its start. */
const backwards = (from: string | undefined, to: string | undefined) =>
  from !== undefined && to !== undefined && from > to;

/**
 * The order book reports (`OrderReportRpcs`): outstanding sales order lines, and purchase
 * order lines over a date range. Both return every matching row up to `ORDER_REPORT_LIMIT`.
 */
export class OrderReportRepo extends Context.Service<
  OrderReportRepo,
  {
    readonly outstandingOrders: (
      input: OutstandingOrdersInput,
    ) => Effect.Effect<ReadonlyArray<OutstandingOrderLine>, ValidationFailed>;
    readonly purchaseOrders: (
      input: PurchaseOrderReportInput,
    ) => Effect.Effect<ReadonlyArray<PurchaseOrderBookLine>, ValidationFailed>;
    readonly ordersDue: (input: OrdersDueInput) => Effect.Effect<OrdersDueAnalysis>;
  }
>()("rl-one/reports/OrderReportRepo") {
  static readonly layer = Layer.effect(
    OrderReportRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const purchasing = yield* PurchasingRepo;
      // The reports add orders up, so they are in Canadian dollars, a US dollar order at its own
      // rate (docs/sales.md, "Orders in US dollars").
      const toCad = sql.literal("coalesce(so.exchange_rate, 1)");

      const outstandingOrders = Effect.fn("OrderReportRepo.outstandingOrders")(function* (
        input: OutstandingOrdersInput,
      ) {
        if (backwards(input.dueFrom, input.dueTo))
          return yield* fail("`dueTo` is before `dueFrom`");
        if (backwards(input.orderedFrom, input.orderedTo)) {
          return yield* fail("`orderedTo` is before `orderedFrom`");
        }
        if (backwards(input.customerFrom, input.customerTo)) {
          return yield* fail("`customerTo` comes before `customerFrom`");
        }
        const where = [
          sql`l.status = 'open'`,
          sql`l.quantity > l.despatched_qty`,
          ...(input.partDespatchedOnly ? [sql`l.despatched_qty > 0`] : []),
          ...(input.dueFrom ? [sql`due.on_date >= ${input.dueFrom}::date`] : []),
          ...(input.dueTo ? [sql`due.on_date <= ${input.dueTo}::date`] : []),
          ...(input.orderedFrom ? [sql`so.order_date >= ${input.orderedFrom}::date`] : []),
          ...(input.orderedTo ? [sql`so.order_date <= ${input.orderedTo}::date`] : []),
          ...(input.customerFrom ? [sql`so.customer_code >= ${input.customerFrom}`] : []),
          ...(input.customerTo ? [sql`so.customer_code <= ${input.customerTo}`] : []),
        ];
        const order =
          input.sortBy === "ordered"
            ? sql`so.order_date, so.customer_code, l.order_no, l.line_no`
            : sql`due.on_date, so.customer_code, l.order_no, l.line_no`;
        const routing = input.includeRouting
          ? sql`coalesce((
              SELECT json_agg(json_build_object(
                       'seq', o.seq, 'machineCode', o.machine_code,
                       'operationCode', o.operation_code, 'plannedOn', o.planned_on::text,
                       'bookedQty', o.booked_qty::float8,
                       'complete', o.completed_at IS NOT NULL) ORDER BY o.seq)
              FROM job_operations o WHERE o.wo_no = w.wo_no), '[]'::json)`
          : sql`'[]'::json`;
        // Free stock is the part's open pallets not held for a job or kit, as the stock
        // lists count it (stock/figures.ts).
        return yield* sql`
          SELECT l.id AS "lineId", l.order_no AS "orderNo", l.line_no AS "lineNo",
                 so.order_date::text AS "orderDate", due.on_date::text AS "dueOn",
                 so.customer_code AS "customerCode", c.name AS "customerName",
                 coalesce(nullif(l.customer_po, ''), so.customer_po) AS "customerPo",
                 l.order_type AS "orderType", l.part_id AS "partId", p.part_no AS "partNo",
                 s.item_no AS "specNo", v.version_no AS "versionNo", l.description,
                 l.quantity::float8 AS quantity, l.despatched_qty::float8 AS "despatchedQty",
                 (l.quantity - l.despatched_qty)::float8 AS "outstandingQty",
                 l.price::float8 AS price, l.price_unit_code AS "priceUnitCode",
                 round(${sql.literal(OUTSTANDING_VALUE())} * ${toCad}, 2)::float8
                   AS "outstandingValue",
                 coalesce(fs.free, 0)::float8 AS "freeStock",
                 w.wo_no AS "worksOrderNo", w.status AS "worksOrderStatus",
                 ${routing} AS routing
          FROM sales_order_lines l
          JOIN sales_orders so ON so.order_no = l.order_no
          JOIN customers c ON c.code = so.customer_code
          JOIN parts p ON p.id = l.part_id
          LEFT JOIN spec_versions v ON v.id = p.spec_version_id
          LEFT JOIN specs s ON s.id = v.spec_id
          LEFT JOIN works_orders w ON w.sales_order_line_id = l.id
          CROSS JOIN LATERAL (SELECT ${sql.literal(nextDueOn("l"))} AS on_date) due
          LEFT JOIN LATERAL (
            SELECT sum(pl.quantity) FILTER (WHERE pl.works_order_no IS NULL) AS free
            FROM pallets pl WHERE pl.part_id = l.part_id AND pl.quantity > 0
          ) fs ON true
          WHERE ${sql.and(where)}
          ORDER BY ${order}
          LIMIT ${ORDER_REPORT_LIMIT}
        `.pipe(Effect.flatMap(decodeOutstanding), Effect.orDie);
      });

      const purchaseOrders = Effect.fn("OrderReportRepo.purchaseOrders")(function* (
        input: PurchaseOrderReportInput,
      ) {
        if (backwards(input.from, input.to))
          return yield* fail("The first date is after the last date");
        if (!input.outstandingOnly) {
          if (input.from === undefined || input.to === undefined) {
            return yield* fail("a report of every line needs a date range");
          }
          if (daysBetween(input.from, input.to) >= PURCHASE_ORDER_REPORT_MAX_DAYS) {
            return yield* fail(
              `a purchase order report covers at most ${PURCHASE_ORDER_REPORT_MAX_DAYS} days`,
            );
          }
        }
        const range =
          input.dateBasis === "ordered"
            ? {
                ...(input.from ? { orderedFrom: input.from } : {}),
                ...(input.to ? { orderedTo: input.to } : {}),
              }
            : {
                ...(input.from ? { dueFrom: input.from } : {}),
                ...(input.to ? { dueTo: input.to } : {}),
              };
        return yield* purchasing.listPurchaseOrderLines({
          ...range,
          ...(input.supplierCode ? { supplierCode: input.supplierCode } : {}),
          ...(input.type ? { type: input.type } : {}),
          ...(input.category ? { category: input.category } : {}),
          ...(input.outstandingOnly ? { outstandingOnly: true } : { notCancelled: true }),
          sortBy: input.dateBasis,
          unpaged: true,
          limit: ORDER_REPORT_LIMIT,
        });
      });

      const ordersDue = Effect.fn("OrderReportRepo.ordersDue")(function* (input: OrdersDueInput) {
        const buckets = ordersDueBuckets(input.asOf);
        // Each delivery a line still owes (deliveries.ts), so a line called off in instalments
        // counts each instalment in its own week, as the despatch due list does.
        const rows = yield* sql`
          SELECT l.id AS "lineId", l.order_no AS "orderNo", l.line_no AS "lineNo",
                 so.customer_code AS "customerCode", c.name AS "customerName",
                 coalesce(nullif(l.customer_po, ''), so.customer_po, '') AS "customerPo",
                 l.part_id AS "partId", p.part_no AS "partNo", l.description,
                 d.seq AS "callOffSeq", d.reference AS "callOffReference",
                 d.due_on::text AS "dueOn", d.quantity::float8 AS quantity,
                 round(${sql.literal(VALUE_TO_SHIP("d.quantity"))} * ${toCad}, 2)::float8 AS value,
                 w.wo_no AS "worksOrderNo", m.code AS "machineCode", m.description AS "machineName"
          FROM sales_order_lines l
          JOIN sales_orders so ON so.order_no = l.order_no
          JOIN customers c ON c.code = so.customer_code
          JOIN parts p ON p.id = l.part_id
          CROSS JOIN LATERAL (${sql.literal(outstandingDeliveries("l"))}) d
          LEFT JOIN works_orders w
            ON w.sales_order_line_id = l.id AND w.status IN ('open', 'in_progress')
          LEFT JOIN LATERAL (
            SELECT o.machine_code FROM job_operations o
            WHERE o.wo_no = w.wo_no AND o.completed_at IS NULL
            ORDER BY ${sql.literal(stepDone("o"))}, o.seq LIMIT 1
          ) nxt ON true
          LEFT JOIN machines m ON m.code = nxt.machine_code
          WHERE l.status = 'open' AND so.status = 'open' AND l.quantity > l.despatched_qty
            ${input.customerCode ? sql`AND so.customer_code = ${input.customerCode}` : sql``}
          ORDER BY d.due_on, so.customer_code, l.order_no, l.line_no, d.seq NULLS LAST
          LIMIT ${ORDER_REPORT_LIMIT}
        `.pipe(Effect.flatMap(decodeDue), Effect.orDie);
        return {
          asOf: input.asOf,
          buckets,
          rows: rows.map((r) => ({
            ...r,
            dueOn: r.dueOn as IsoDate,
            bucket: ordersDueBucketOf(buckets, r.dueOn),
          })),
        } satisfies OrdersDueAnalysis;
      });

      return OrderReportRepo.of({ outstandingOrders, purchaseOrders, ordersDue });
    }),
  );
}
