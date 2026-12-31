import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import {
  customerCodes,
  kitPartNos,
  materialGrades,
  seedUserId,
  sundryPartNos,
  supplierCodes,
} from "./catalogue.ts";
import { seedRequestCompany } from "./quoteRequests.ts";
import { seedPriceBookCodes } from "./quoting.ts";

const decodeCount = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ n: Schema.Number })));

/** How many of the seed's customer and supplier accounts exist. */
export const countSeeded = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`
    SELECT ((SELECT count(*) FROM customers WHERE code IN ${sql.in(customerCodes)})
          + (SELECT count(*) FROM suppliers WHERE code IN ${sql.in(supplierCodes)}))::float8 AS n
  `.pipe(Effect.flatMap(decodeCount), Effect.orDie);
  return rows[0]?.n ?? 0;
});

/**
 * Delete everything the seed made for its own accounts, children first, in one
 * transaction: documents of the seed's customers and suppliers, their specs and parts, and
 * the board and sundry parts of the seed's grades. Shared master data (reference codes,
 * flutes, machines, styles, board grades) stays: the seed upserts it, and test data may use
 * the same rows. Test records (random 10-character `ZZ` codes) are never touched.
 */
export const resetSeeded = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const c = sql.in(customerCodes);
  const s = sql.in(supplierCodes);
  yield* Effect.gen(function* () {
    yield* sql`
      CREATE TEMP TABLE seed_parts ON COMMIT DROP AS
      SELECT id FROM parts
      WHERE customer_code IN ${c}
         OR part_no IN ${sql.in([...sundryPartNos, ...kitPartNos])}
         OR (kind = 'board' AND material_id IN (SELECT id FROM materials
                                               WHERE grade IN ${sql.in(materialGrades)}))
    `;
    yield* sql`
      CREATE TEMP TABLE seed_jobs ON COMMIT DROP AS
      SELECT wo_no FROM works_orders WHERE part_id IN (SELECT id FROM seed_parts)
    `;
    yield* sql`
      CREATE TEMP TABLE seed_pallets ON COMMIT DROP AS
      SELECT id FROM pallets WHERE part_id IN (SELECT id FROM seed_parts)
    `;
    yield* sql`
      CREATE TEMP TABLE seed_pos ON COMMIT DROP AS
      SELECT po_no FROM purchase_orders WHERE supplier_code IN ${s}
    `;
    yield* sql`
      CREATE TEMP TABLE seed_stocktakes ON COMMIT DROP AS
      SELECT id FROM stocktakes WHERE created_by = ${seedUserId} OR customer_code IN ${c}
    `;

    // Customer order-status links.
    yield* sql`DELETE FROM portal_requests WHERE customer_code IN ${c}`;
    yield* sql`DELETE FROM status_links WHERE customer_code IN ${c}`;

    // Quoting: the seed customers' quotes (before their specs), price-increase lines for them,
    // and the seed's price books with anything raised on them.
    yield* sql`DELETE FROM quotes WHERE customer_code IN ${c}`;
    yield* sql`
      DELETE FROM quote_requests WHERE customer_code IN ${c} OR company = ${seedRequestCompany}
    `;
    yield* sql`DELETE FROM design_requests WHERE customer_code IN ${c}`;
    yield* sql`DELETE FROM price_increase_changes WHERE customer_code IN ${c}`;
    yield* sql`DELETE FROM price_increase_customers WHERE customer_code IN ${c}`;
    yield* sql`DELETE FROM price_increases WHERE book_code IN ${sql.in(seedPriceBookCodes)}`;
    yield* sql`DELETE FROM board_price_books WHERE code IN ${sql.in(seedPriceBookCodes)}`;

    // Complaints, before the returns, orders and credit notes they link (their links go with them).
    yield* sql`DELETE FROM complaints WHERE customer_code IN ${c}`;

    // Customer returns made on the seeded despatches by hand since (their lines go with them).
    yield* sql`DELETE FROM customer_returns WHERE customer_code IN ${c}`;

    // Invoices and credit notes (credits point at invoice lines: one statement drops both).
    yield* sql`
      DELETE FROM invoice_lines
      WHERE invoice_id IN (SELECT id FROM invoices WHERE customer_code IN ${c})
    `;
    yield* sql`DELETE FROM invoices WHERE customer_code IN ${c}`;
    yield* sql`
      DELETE FROM despatch_pallets WHERE despatch_line_id IN (
        SELECT l.id FROM despatch_lines l JOIN despatch_notes d ON d.despatch_no = l.despatch_no
        WHERE d.customer_code IN ${c})
    `;
    yield* sql`
      DELETE FROM despatch_lines
      WHERE despatch_no IN (SELECT despatch_no FROM despatch_notes WHERE customer_code IN ${c})
    `;
    yield* sql`
      DELETE FROM despatch_proofs
      WHERE despatch_no IN (SELECT despatch_no FROM despatch_notes WHERE customer_code IN ${c})
    `;
    yield* sql`DELETE FROM despatch_notes WHERE customer_code IN ${c}`;

    // Stock: the seed's stocktakes (with every line on them) and any lines for its parts.
    yield* sql`
      DELETE FROM stocktake_counts WHERE line_id IN (
        SELECT id FROM stocktake_lines
        WHERE stocktake_id IN (SELECT id FROM seed_stocktakes)
           OR part_id IN (SELECT id FROM seed_parts))
    `;
    yield* sql`
      DELETE FROM stocktake_lines
      WHERE stocktake_id IN (SELECT id FROM seed_stocktakes)
         OR part_id IN (SELECT id FROM seed_parts)
    `;
    yield* sql`DELETE FROM stocktakes WHERE id IN (SELECT id FROM seed_stocktakes)`;
    yield* sql`
      DELETE FROM material_issues
      WHERE wo_no IN (SELECT wo_no FROM seed_jobs) OR pallet_id IN (SELECT id FROM seed_pallets)
    `;
    yield* sql`
      DELETE FROM job_leftovers
      WHERE wo_no IN (SELECT wo_no FROM seed_jobs) OR pallet_id IN (SELECT id FROM seed_pallets)
    `;
    yield* sql`
      DELETE FROM stock_movements
      WHERE pallet_id IN (SELECT id FROM seed_pallets) OR part_id IN (SELECT id FROM seed_parts)
    `;
    yield* sql`DELETE FROM pallets WHERE id IN (SELECT id FROM seed_pallets)`;
    yield* sql`DELETE FROM job_receipts WHERE wo_no IN (SELECT wo_no FROM seed_jobs)`;

    // Purchasing.
    // Supplier returns and invoices made on the seeded receipts by hand since.
    const seedGrnLines = sql`
      SELECT gl.id FROM goods_receipt_lines gl JOIN goods_receipts g ON g.grn_no = gl.grn_no
      WHERE g.po_no IN (SELECT po_no FROM seed_pos)`;
    const seedPoLines = sql`
      SELECT id FROM purchase_order_lines WHERE po_no IN (SELECT po_no FROM seed_pos)`;
    yield* sql`
      DELETE FROM purchase_invoice_lines
      WHERE grn_line_id IN (${seedGrnLines}) OR charge_po_no IN (SELECT po_no FROM seed_pos)
         OR charge_wo_no IN (SELECT wo_no FROM seed_jobs)
         OR po_line_id IN (${seedPoLines})
         OR follow_up_id IN (SELECT id FROM purchase_follow_ups WHERE po_line_id IN (${seedPoLines}))
    `;
    yield* sql`DELETE FROM purchase_follow_ups WHERE po_line_id IN (${seedPoLines})`;
    yield* sql`DELETE FROM supplier_returns WHERE grn_line_id IN (${seedGrnLines})`;
    yield* sql`
      DELETE FROM purchase_invoices pi WHERE supplier_code IN ${s}
        AND NOT EXISTS (SELECT 1 FROM purchase_invoice_lines il WHERE il.invoice_id = pi.id
                          AND il.grn_line_id IS NOT NULL)
    `;
    yield* sql`
      DELETE FROM goods_receipt_lines
      WHERE grn_no IN (SELECT grn_no FROM goods_receipts WHERE po_no IN (SELECT po_no FROM seed_pos))
    `;
    yield* sql`DELETE FROM goods_receipts WHERE po_no IN (SELECT po_no FROM seed_pos)`;
    yield* sql`DELETE FROM purchase_order_lines WHERE po_no IN (SELECT po_no FROM seed_pos)`;
    yield* sql`DELETE FROM purchase_orders WHERE po_no IN (SELECT po_no FROM seed_pos)`;
    yield* sql`
      DELETE FROM supplier_part_prices
      WHERE supplier_code IN ${s} OR part_id IN (SELECT id FROM seed_parts)
    `;

    // Production (kit jobs list their components; component jobs point at their kit job).
    yield* sql`
      DELETE FROM kit_job_components
      WHERE kit_wo_no IN (SELECT wo_no FROM seed_jobs) OR part_id IN (SELECT id FROM seed_parts)
    `;
    yield* sql`UPDATE works_orders SET kit_wo_no = NULL WHERE kit_wo_no IN (SELECT wo_no FROM seed_jobs)`;
    yield* sql`
      DELETE FROM production_bookings WHERE job_operation_id IN (
        SELECT id FROM job_operations WHERE wo_no IN (SELECT wo_no FROM seed_jobs))
    `;
    yield* sql`DELETE FROM job_operations WHERE wo_no IN (SELECT wo_no FROM seed_jobs)`;
    yield* sql`
      DELETE FROM sales_order_line_amendments WHERE sales_order_line_id IN (
        SELECT l.id FROM sales_order_lines l JOIN sales_orders o ON o.order_no = l.order_no
        WHERE o.customer_code IN ${c})
    `;
    yield* sql`DELETE FROM works_orders WHERE wo_no IN (SELECT wo_no FROM seed_jobs)`;

    // Sales.
    yield* sql`
      DELETE FROM sales_order_charges
      WHERE order_no IN (SELECT order_no FROM sales_orders WHERE customer_code IN ${c})
    `;
    yield* sql`
      DELETE FROM sales_order_call_offs WHERE sales_order_line_id IN (
        SELECT l.id FROM sales_order_lines l JOIN sales_orders o ON o.order_no = l.order_no
        WHERE o.customer_code IN ${c})
    `;
    yield* sql`
      DELETE FROM sales_order_lines
      WHERE order_no IN (SELECT order_no FROM sales_orders WHERE customer_code IN ${c})
    `;
    yield* sql`DELETE FROM sales_orders WHERE customer_code IN ${c}`;
    // The seed's customer price increases, now covering no one.
    yield* sql`
      DELETE FROM price_increases pi
      WHERE pi.kind = 'customer' AND pi.created_by = ${seedUserId}
        AND NOT EXISTS (SELECT 1 FROM price_increase_customers pc WHERE pc.increase_id = pi.id)
    `;
    yield* sql`DELETE FROM customer_prices WHERE customer_code IN ${c}`;

    // Specs and parts (finished parts point at spec versions, specs at board parts).
    yield* sql`DELETE FROM crm_tasks WHERE customer_code IN ${c}`;
    yield* sql`DELETE FROM customer_activities WHERE customer_code IN ${c}`;
    yield* sql`
      DELETE FROM spec_samples
      WHERE spec_id IN (SELECT id FROM specs WHERE customer_code IN ${c})
    `;
    yield* sql`DELETE FROM parts WHERE id IN (SELECT id FROM seed_parts) AND kind = 'finished'`;
    yield* sql`
      DELETE FROM tooling t USING specs s, spec_versions v
      WHERE v.spec_id = s.id AND s.customer_code IN ${c}
        AND ((t.kind = 'die' AND v.die_ref <> '' AND upper(t.number) = upper(btrim(v.die_ref)))
          OR (t.kind = 'plate' AND v.print_ref <> '' AND upper(t.number) = upper(btrim(v.print_ref))))
    `;
    yield* sql`
      DELETE FROM spec_components
      WHERE component_spec_id IN (SELECT id FROM specs WHERE customer_code IN ${c})
    `;
    yield* sql`
      DELETE FROM spec_versions
      WHERE spec_id IN (SELECT id FROM specs WHERE customer_code IN ${c})
    `;
    yield* sql`DELETE FROM specs WHERE customer_code IN ${c}`;
    yield* sql`DELETE FROM parts WHERE id IN (SELECT id FROM seed_parts)`;

    // What the seed user followed: the next load's orders may take the same numbers.
    yield* sql`DELETE FROM record_watches WHERE user_id = ${seedUserId}`;

    // Accounts.
    yield* sql`DELETE FROM contacts WHERE customer_code IN ${c}`;
    yield* sql`DELETE FROM delivery_addresses WHERE customer_code IN ${c}`;
    yield* sql`DELETE FROM customers WHERE code IN ${c}`;
    yield* sql`DELETE FROM supplier_materials WHERE supplier_code IN ${s}`;
    yield* sql`DELETE FROM supplier_contacts WHERE supplier_code IN ${s}`;
    yield* sql`DELETE FROM supplier_addresses WHERE supplier_code IN ${s}`;
    yield* sql`DELETE FROM suppliers WHERE code IN ${s}`;
  }).pipe(sql.withTransaction, Effect.orDie);
});
