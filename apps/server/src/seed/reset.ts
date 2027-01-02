import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { rowsOf } from "../shared/rows.ts";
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

const readCounts = rowsOf({ n: Schema.Number });

/** How many of the seed's customer and supplier accounts exist. */
export const countSeeded = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const [count] = yield* sql`
    SELECT ((SELECT count(*) FROM customers WHERE code IN ${sql.in(customerCodes)})
          + (SELECT count(*) FROM suppliers WHERE code IN ${sql.in(supplierCodes)}))::float8 AS n
  `.pipe(readCounts);
  return count!.n;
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
  const drop = (where: Statement.Fragment, ...tables: ReadonlyArray<string>) =>
    Effect.forEach(tables, (table) => sql`DELETE FROM ${sql(table)} WHERE ${where}`);
  const keep = (name: string, query: Statement.Fragment) =>
    sql`CREATE TEMP TABLE ${sql(name)} ON COMMIT DROP AS ${query}`;
  const c = sql.in(customerCodes);
  const s = sql.in(supplierCodes);
  const ofCustomers = sql`customer_code IN ${c}`;
  const ofSuppliers = sql`supplier_code IN ${s}`;
  const parts = sql`(SELECT id FROM seed_parts)`;
  const jobs = sql`(SELECT wo_no FROM seed_jobs)`;
  const pallets = sql`(SELECT id FROM seed_pallets)`;
  const pos = sql`(SELECT po_no FROM seed_pos)`;
  const stocktakes = sql`(SELECT id FROM seed_stocktakes)`;
  const shipments = sql`(SELECT despatch_no FROM despatch_notes WHERE customer_code IN ${c})`;
  const orders = sql`(SELECT order_no FROM sales_orders WHERE customer_code IN ${c})`;
  const orderLines = sql`(SELECT id FROM sales_order_lines WHERE order_no IN ${orders})`;
  const specs = sql`(SELECT id FROM specs WHERE customer_code IN ${c})`;
  yield* Effect.gen(function* () {
    yield* keep(
      "seed_parts",
      sql`
        SELECT id FROM parts
        WHERE customer_code IN ${c}
           OR part_no IN ${sql.in([...sundryPartNos, ...kitPartNos])}
           OR (kind = 'board' AND material_id IN (SELECT id FROM materials
                                                 WHERE grade IN ${sql.in(materialGrades)}))`,
    );
    yield* keep("seed_jobs", sql`SELECT wo_no FROM works_orders WHERE part_id IN ${parts}`);
    yield* keep("seed_pallets", sql`SELECT id FROM pallets WHERE part_id IN ${parts}`);
    yield* keep("seed_pos", sql`SELECT po_no FROM purchase_orders WHERE supplier_code IN ${s}`);
    yield* keep(
      "seed_stocktakes",
      sql`SELECT id FROM stocktakes WHERE created_by = ${seedUserId} OR customer_code IN ${c}`,
    );

    // Customer order-status links, then the seed customers' quotes (before their specs),
    // price-increase lines for them, and the seed's price books with anything raised on them.
    yield* drop(ofCustomers, "portal_requests", "status_links", "quotes");
    yield* drop(sql`${ofCustomers} OR company = ${seedRequestCompany}`, "quote_requests");
    yield* drop(
      ofCustomers,
      "design_requests",
      "price_increase_changes",
      "price_increase_customers",
    );
    yield* drop(sql`book_code IN ${sql.in(seedPriceBookCodes)}`, "price_increases");
    yield* drop(sql`code IN ${sql.in(seedPriceBookCodes)}`, "board_price_books");

    // Complaints, before the returns, orders and credit notes they link, and the returns made on
    // the seeded despatches by hand since (the links and lines of both go with them).
    yield* drop(ofCustomers, "complaints", "customer_returns");

    // Invoices and credit notes (credits point at invoice lines: one statement drops both).
    yield* drop(
      sql`invoice_id IN (SELECT id FROM invoices WHERE customer_code IN ${c})`,
      "invoice_lines",
    );
    yield* drop(ofCustomers, "invoices");
    yield* drop(
      sql`despatch_line_id IN (SELECT id FROM despatch_lines WHERE despatch_no IN ${shipments})`,
      "despatch_pallets",
    );
    yield* drop(sql`despatch_no IN ${shipments}`, "despatch_lines", "despatch_proofs");
    yield* drop(ofCustomers, "despatch_notes");

    // Stock: the seed's stocktakes (with every line on them) and any lines for its parts.
    const counted = sql`stocktake_id IN ${stocktakes} OR part_id IN ${parts}`;
    yield* drop(
      sql`line_id IN (SELECT id FROM stocktake_lines WHERE ${counted})`,
      "stocktake_counts",
    );
    yield* drop(counted, "stocktake_lines");
    yield* drop(sql`id IN ${stocktakes}`, "stocktakes");
    yield* drop(
      sql`wo_no IN ${jobs} OR pallet_id IN ${pallets}`,
      "material_issues",
      "job_leftovers",
    );
    yield* drop(sql`pallet_id IN ${pallets} OR part_id IN ${parts}`, "stock_movements");
    yield* drop(sql`id IN ${pallets}`, "pallets");
    yield* drop(sql`wo_no IN ${jobs}`, "job_receipts");

    // Purchasing, with the supplier returns and invoices made on the seeded receipts by hand since.
    const receipts = sql`(SELECT grn_no FROM goods_receipts WHERE po_no IN ${pos})`;
    const ofReceipts = sql`
      grn_line_id IN (SELECT id FROM goods_receipt_lines WHERE grn_no IN ${receipts})`;
    const ofPoLines = sql`
      po_line_id IN (SELECT id FROM purchase_order_lines WHERE po_no IN ${pos})`;
    yield* drop(
      sql`${ofReceipts} OR charge_po_no IN ${pos} OR charge_wo_no IN ${jobs} OR ${ofPoLines}
          OR follow_up_id IN (SELECT id FROM purchase_follow_ups WHERE ${ofPoLines})`,
      "purchase_invoice_lines",
    );
    yield* drop(ofPoLines, "purchase_follow_ups");
    yield* drop(ofReceipts, "supplier_returns");
    yield* drop(
      sql`${ofSuppliers}
          AND NOT EXISTS (SELECT 1 FROM purchase_invoice_lines il
                          WHERE il.invoice_id = purchase_invoices.id AND il.grn_line_id IS NOT NULL)`,
      "purchase_invoices",
    );
    yield* drop(sql`grn_no IN ${receipts}`, "goods_receipt_lines");
    yield* drop(sql`po_no IN ${pos}`, "goods_receipts", "purchase_order_lines", "purchase_orders");
    yield* drop(sql`${ofSuppliers} OR part_id IN ${parts}`, "supplier_part_prices");

    // Production (kit jobs list their components; component jobs point at their kit job).
    yield* drop(sql`kit_wo_no IN ${jobs} OR part_id IN ${parts}`, "kit_job_components");
    yield* sql`UPDATE works_orders SET kit_wo_no = NULL WHERE kit_wo_no IN ${jobs}`;
    yield* drop(
      sql`job_operation_id IN (SELECT id FROM job_operations WHERE wo_no IN ${jobs})`,
      "production_bookings",
    );
    yield* drop(sql`wo_no IN ${jobs}`, "job_operations");
    yield* drop(sql`sales_order_line_id IN ${orderLines}`, "sales_order_line_amendments");
    yield* drop(sql`wo_no IN ${jobs}`, "works_orders");

    // Sales.
    yield* drop(sql`order_no IN ${orders}`, "sales_order_charges");
    yield* drop(sql`sales_order_line_id IN ${orderLines}`, "sales_order_call_offs");
    yield* drop(sql`order_no IN ${orders}`, "sales_order_lines");
    yield* drop(ofCustomers, "sales_orders");
    // The seed's customer price increases, now covering no one.
    yield* drop(
      sql`kind = 'customer' AND created_by = ${seedUserId}
          AND NOT EXISTS (SELECT 1 FROM price_increase_customers pc
                          WHERE pc.increase_id = price_increases.id)`,
      "price_increases",
    );

    // Specs and parts (finished parts point at spec versions, specs at board parts).
    yield* drop(ofCustomers, "customer_prices", "crm_tasks", "customer_activities");
    yield* drop(sql`spec_id IN ${specs}`, "spec_samples");
    yield* drop(sql`id IN ${parts} AND kind = 'finished'`, "parts");
    yield* sql`
      DELETE FROM tooling t USING specs s, spec_versions v
      WHERE v.spec_id = s.id AND s.customer_code IN ${c}
        AND ((t.kind = 'die' AND v.die_ref <> '' AND upper(t.number) = upper(btrim(v.die_ref)))
          OR (t.kind = 'plate' AND v.print_ref <> '' AND upper(t.number) = upper(btrim(v.print_ref))))
    `;
    yield* drop(sql`component_spec_id IN ${specs}`, "spec_components");
    yield* drop(sql`spec_id IN ${specs}`, "spec_versions");
    yield* drop(ofCustomers, "specs");
    yield* drop(sql`id IN ${parts}`, "parts");

    // What the seed user followed: the next load's orders may take the same numbers.
    yield* drop(sql`user_id = ${seedUserId}`, "record_watches");

    // Accounts.
    yield* drop(ofCustomers, "contacts", "delivery_addresses");
    yield* drop(sql`code IN ${c}`, "customers");
    yield* drop(ofSuppliers, "supplier_materials", "supplier_contacts", "supplier_addresses");
    yield* drop(sql`code IN ${s}`, "suppliers");
  }).pipe(sql.withTransaction, Effect.orDie);
});
