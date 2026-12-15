import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import {
  customerCodes,
  kitPartNos,
  materialGrades,
  sundryPartNos,
  supplierCodes,
} from "./catalogue.ts";

/**
 * Services stamp `created_at`, `completed_at`, `issued_at` and the like with `now()`. Move
 * the seed's rows to the business dates they carry (order, despatch, invoice, booking and
 * receipt dates), so a dashboard over the last 12 months sees a history, not one day.
 */
export const backdateSeeded = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const c = sql.in(customerCodes);
  const s = sql.in(supplierCodes);
  yield* Effect.gen(function* () {
    // Sales orders: created at the order date, last touched by their last despatch.
    yield* sql`
      UPDATE sales_orders
      SET created_at = order_date + time '08:00' + (order_no % 420) * interval '1 minute',
          updated_at = order_date + time '08:00' + (order_no % 420) * interval '1 minute'
      WHERE customer_code IN ${c}
    `;
    yield* sql`
      UPDATE sales_orders so
      SET updated_at = d.last + time '13:30'
      FROM (SELECT sol.order_no, max(dn.despatch_date) AS last
            FROM despatch_lines dl
            JOIN despatch_notes dn ON dn.despatch_no = dl.despatch_no
            JOIN sales_order_lines sol ON sol.id = dl.sales_order_line_id
            GROUP BY sol.order_no) d
      WHERE d.order_no = so.order_no AND so.customer_code IN ${c}
    `;
    yield* sql`
      UPDATE sales_order_lines l SET created_at = o.created_at
      FROM sales_orders o WHERE o.order_no = l.order_no AND o.customer_code IN ${c}
    `;

    // Jobs: raised with the order line, job sheet issued the next morning, operations and
    // jobs completed at their last booking.
    yield* sql`
      CREATE TEMP TABLE seed_jobs_bd ON COMMIT DROP AS
      SELECT w.wo_no FROM works_orders w
      JOIN sales_order_lines l ON l.id = w.sales_order_line_id
      JOIN sales_orders o ON o.order_no = l.order_no
      WHERE o.customer_code IN ${c}
    `;
    yield* sql`
      UPDATE works_orders w SET created_at = l.created_at
      FROM sales_order_lines l
      WHERE l.id = w.sales_order_line_id AND w.wo_no IN (SELECT wo_no FROM seed_jobs_bd)
    `;
    // A kit's component jobs are raised with its kit job.
    yield* sql`
      UPDATE works_orders c SET created_at = k.created_at
      FROM works_orders k
      WHERE c.kit_wo_no = k.wo_no AND k.wo_no IN (SELECT wo_no FROM seed_jobs_bd)
    `;
    yield* sql`
      INSERT INTO seed_jobs_bd
      SELECT wo_no FROM works_orders WHERE kit_wo_no IN (SELECT wo_no FROM seed_jobs_bd)
    `;
    yield* sql`
      UPDATE works_orders SET job_sheet_printed_at = least(created_at + interval '22 hours', now())
      WHERE job_sheet_printed_at IS NOT NULL AND wo_no IN (SELECT wo_no FROM seed_jobs_bd)
    `;
    yield* sql`
      UPDATE production_bookings b SET created_at = b.booked_at
      FROM job_operations o
      WHERE o.id = b.job_operation_id AND o.wo_no IN (SELECT wo_no FROM seed_jobs_bd)
    `;
    yield* sql`
      UPDATE job_operations o
      SET completed_at = coalesce(
        (SELECT max(b.booked_at) FROM production_bookings b WHERE b.job_operation_id = o.id),
        (SELECT max(b.booked_at) FROM production_bookings b
         JOIN job_operations o2 ON o2.id = b.job_operation_id WHERE o2.wo_no = o.wo_no),
        o.completed_at)
      WHERE o.completed_at IS NOT NULL AND o.wo_no IN (SELECT wo_no FROM seed_jobs_bd)
    `;
    yield* sql`
      UPDATE works_orders w
      SET completed_at = (SELECT max(o.completed_at) FROM job_operations o WHERE o.wo_no = w.wo_no)
      WHERE w.status = 'complete' AND w.wo_no IN (SELECT wo_no FROM seed_jobs_bd)
    `;

    // Despatch notes and invoices: issued the next morning, posted about a week later.
    yield* sql`
      UPDATE despatch_notes SET created_at = despatch_date + time '13:30'
      WHERE customer_code IN ${c}
    `;
    yield* sql`
      UPDATE invoices
      SET created_at = least(invoice_date + time '13:35', now()),
          issued_at = CASE WHEN issued_at IS NULL THEN NULL
                           ELSE least(invoice_date + interval '1 day 9 hours', now()) END,
          posted_at = CASE WHEN posted_at IS NULL THEN NULL
                           ELSE least(invoice_date + interval '8 days 10 hours', now()) END
      WHERE customer_code IN ${c}
    `;

    // Price lists start at the first order.
    yield* sql`
      UPDATE customer_price_history h
      SET changed_at = (SELECT min(o.created_at) FROM sales_order_lines l
                        JOIN sales_orders o ON o.order_no = l.order_no
                        WHERE l.part_id = cp.part_id AND o.customer_code = cp.customer_code)
      FROM customer_prices cp
      WHERE cp.id = h.customer_price_id AND cp.customer_code IN ${c}
        AND h.reason NOT ILIKE '%price increase%'
    `;

    // Specs went live with their first order.
    yield* sql`
      UPDATE spec_versions v
      SET updated_at = greatest(v.created_at, coalesce(
        (SELECT min(o.created_at) FROM parts p
         JOIN sales_order_lines l ON l.part_id = p.id
         JOIN sales_orders o ON o.order_no = l.order_no
         WHERE p.spec_version_id = v.id), v.created_at))
      FROM specs sp
      WHERE sp.id = v.spec_id AND sp.customer_code IN ${c}
    `;
    yield* sql`
      UPDATE parts p SET created_at = v.updated_at
      FROM spec_versions v WHERE v.id = p.spec_version_id AND p.customer_code IN ${c}
    `;

    // Purchasing: orders, receipts and the lines they closed.
    yield* sql`
      UPDATE purchase_orders
      SET created_at = order_date + time '09:00', updated_at = order_date + time '09:00'
      WHERE supplier_code IN ${s}
    `;
    yield* sql`
      UPDATE goods_receipts SET created_at = received_on + time '09:30'
      WHERE po_no IN (SELECT po_no FROM purchase_orders WHERE supplier_code IN ${s})
    `;
    yield* sql`
      UPDATE purchase_order_lines l
      SET completed_at = (SELECT max(g.created_at) FROM goods_receipt_lines gl
                          JOIN goods_receipts g ON g.grn_no = gl.grn_no
                          WHERE gl.po_line_id = l.id)
      WHERE l.completed_at IS NOT NULL
        AND l.po_no IN (SELECT po_no FROM purchase_orders WHERE supplier_code IN ${s})
    `;

    // Pallets: made by their first movement, closed by their last.
    yield* sql`
      UPDATE pallets p
      SET created_at = m.first,
          closed_at = CASE WHEN p.closed_at IS NULL THEN NULL ELSE m.last END
      FROM (SELECT pallet_id, min(occurred_at) AS first, max(occurred_at) AS last
            FROM stock_movements GROUP BY pallet_id) m
      WHERE m.pallet_id = p.id
        AND p.part_id IN (SELECT id FROM parts WHERE customer_code IN ${c}
                          OR part_no IN ${sql.in([...sundryPartNos, ...kitPartNos])}
                          OR (kind = 'board' AND material_id IN (
                                SELECT id FROM materials WHERE grade IN ${sql.in(materialGrades)})))
    `;

    // Accounts were last changed around their last order.
    yield* sql`
      UPDATE customers
      SET updated_at = greatest(created_at, coalesce(
        (SELECT max(order_date) + time '16:00' FROM sales_orders o WHERE o.customer_code = customers.code),
        created_at))
      WHERE code IN ${c}
    `;
  }).pipe(sql.withTransaction, Effect.orDie);
});
