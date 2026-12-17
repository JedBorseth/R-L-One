import {
  type IsoDate,
  SupplierDeliveries,
  SupplierDeliveryRecord,
  type SupplierOnTime,
  type SupplierOnTimeInput,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { monthOf } from "./SummaryRepo.ts";

/** The `SupplierDeliveries` of a set of the query's `lines`, as JSON fields. */
const FIGURES = `
  'received', (count(*) FILTER (WHERE NOT overdue))::int,
  'judged', count(days_late)::int,
  'onTime', (count(*) FILTER (WHERE days_late <= 0))::int,
  'overdue', (count(*) FILTER (WHERE overdue))::int,
  'rate', round((count(*) FILTER (WHERE days_late <= 0))::numeric / nullif(count(days_late), 0), 4)::float8,
  'avgDaysLate', round(avg(days_late) FILTER (WHERE days_late > 0), 1)::float8,
  'avgDaysToDeliver', round(avg(days_to_deliver), 1)::float8`;

const decodeRow = Schema.decodeUnknownEffect(
  Schema.Struct({
    thisMonth: SupplierDeliveries,
    lastMonth: SupplierDeliveries,
    suppliers: Schema.Array(SupplierDeliveryRecord),
  }),
);

/**
 * Supplier deliveries against their due dates (`SupplierDeliveries` in the domain says what
 * counts), for the dashboard and, for one supplier, its page.
 */
export class SupplierOnTimeRepo extends Context.Service<
  SupplierOnTimeRepo,
  { readonly get: (input: SupplierOnTimeInput) => Effect.Effect<SupplierOnTime> }
>()("rl-one/summaries/SupplierOnTimeRepo") {
  static readonly layer = Layer.effect(
    SupplierOnTimeRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const figures = sql.literal(FIGURES);

      const get = Effect.fn("SupplierOnTimeRepo.get")(function* ({
        asOf,
        supplierCode,
      }: SupplierOnTimeInput) {
        const month = `${monthOf(asOf)}-01` as IsoDate;
        const from = `${monthOf(asOf, -1)}-01` as IsoDate;
        const ofSupplier =
          supplierCode === undefined ? sql`true` : sql`po.supplier_code = ${supplierCode}`;
        const rows = yield* sql`
          WITH recent AS (
            -- Orders with a delivery in the two months: the only ones a line can finish on.
            SELECT DISTINCT g.po_no FROM goods_receipts g
            JOIN purchase_orders po ON po.po_no = g.po_no
            WHERE g.cancelled_at IS NULL AND ${ofSupplier}
              AND g.received_on >= ${from}::date AND g.received_on <= ${asOf}::date
          ),
          deliveries AS (
            SELECT gl.po_line_id, max(g.received_on) AS last_on
            FROM recent
            JOIN goods_receipts g ON g.po_no = recent.po_no AND g.cancelled_at IS NULL
            JOIN goods_receipt_lines gl ON gl.grn_no = g.grn_no
            GROUP BY gl.po_line_id
          ),
          lines AS (
            SELECT po.supplier_code, false AS overdue, d.last_on >= ${month}::date AS this_month,
                   d.last_on - l.due_on AS days_late,
                   -- An order written up after the goods came took no days, not fewer.
                   greatest(d.last_on - po.order_date, 0) AS days_to_deliver
            FROM deliveries d
            JOIN purchase_order_lines l ON l.id = d.po_line_id
            JOIN purchase_orders po ON po.po_no = l.po_no
            WHERE l.status = 'complete'
              AND d.last_on >= ${from}::date AND d.last_on <= ${asOf}::date
            UNION ALL
            SELECT po.supplier_code, true, true, ${asOf}::date - l.due_on, NULL
            FROM purchase_order_lines l
            JOIN purchase_orders po ON po.po_no = l.po_no
            WHERE l.status IN ('open', 'part_received') AND po.status = 'open'
              AND l.due_on < ${asOf}::date AND ${ofSupplier}
          )
          SELECT
            (SELECT json_build_object(${figures}) FROM lines WHERE this_month) AS "thisMonth",
            (SELECT json_build_object(${figures}) FROM lines WHERE NOT this_month) AS "lastMonth",
            (SELECT coalesce(json_agg(x.record ORDER BY x.rate NULLS LAST, x.late DESC,
                                                        x.supplier_code), '[]'::json)
             FROM (
               SELECT lines.supplier_code, avg((days_late <= 0)::int) AS rate,
                      count(*) FILTER (WHERE days_late > 0) AS late,
                      json_build_object('supplierCode', lines.supplier_code, 'supplierName', s.name,
                                        'isOutworker', s.is_outworker, ${figures}) AS record
               FROM lines JOIN suppliers s ON s.code = lines.supplier_code
               GROUP BY lines.supplier_code, s.name, s.is_outworker
             ) x) AS suppliers
        `.pipe(Effect.orDie);
        return { from, ...(yield* decodeRow(rows[0]).pipe(Effect.orDie)) };
      });

      return SupplierOnTimeRepo.of({ get });
    }),
  );
}
