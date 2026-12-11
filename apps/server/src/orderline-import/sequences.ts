/**
 * After the documents are in, every number series moves past the numbers it now holds, so
 * the next document RL One numbers never collides with an OrderlineBOX one.
 */
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { type Run, warn } from "./Run.ts";

/** Where each series' numbers live, and the part of that column the series owns. */
const SERIES: ReadonlyArray<{
  readonly name: string;
  readonly query: string;
}> = [
  { name: "spec", query: "SELECT max(spec_no) AS n FROM specs" },
  { name: "sales_order", query: "SELECT max(order_no) AS n FROM sales_orders" },
  {
    name: "po_bought_in",
    query: "SELECT max(po_no) AS n FROM purchase_orders WHERE po_no BETWEEN 40000 AND 49999",
  },
  {
    name: "po_sundry",
    query: "SELECT max(po_no) AS n FROM purchase_orders WHERE po_no BETWEEN 50000 AND 69999",
  },
  { name: "po_board", query: "SELECT max(po_no) AS n FROM purchase_orders WHERE po_no >= 70000" },
  { name: "grn", query: "SELECT max(grn_no) AS n FROM goods_receipts" },
  {
    name: "despatch",
    query: `SELECT greatest(
      (SELECT max(despatch_no) FROM despatch_notes WHERE despatch_no BETWEEN 500000 AND 699999),
      (SELECT max(invoice_no) FROM invoices
        WHERE type = 'invoice' AND invoice_no BETWEEN 500000 AND 699999)) AS n`,
  },
  {
    name: "manual_invoice",
    query: "SELECT max(invoice_no) AS n FROM invoices WHERE invoice_no BETWEEN 700000 AND 899999",
  },
  {
    name: "credit_note",
    query: "SELECT max(invoice_no) AS n FROM invoices WHERE invoice_no >= 900000",
  },
  {
    name: "stock_job",
    query: `SELECT max(wo_no) AS n FROM works_orders
      WHERE sales_order_line_id IS NULL AND wo_no BETWEEN 1000000 AND 9999999`,
  },
];

/** Imported numbers that fall in no series' range: kept, but worth a look. */
const OUT_OF_RANGE: ReadonlyArray<{ readonly label: string; readonly query: string }> = [
  {
    label: "purchase order",
    query: "SELECT po_no AS n FROM purchase_orders WHERE po_no < 40000",
  },
  {
    label: "despatch note",
    query:
      "SELECT despatch_no AS n FROM despatch_notes WHERE despatch_no NOT BETWEEN 500000 AND 699999",
  },
];

const SequenceRow = Schema.Struct({
  name: Schema.String,
  next_value: Schema.Int,
  max_value: Schema.NullOr(Schema.Int),
});
export type SequenceRow = typeof SequenceRow.Type;
const decodeSequences = Schema.decodeUnknownEffect(Schema.Array(SequenceRow));
const decodeMax = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ n: Schema.NullOr(Schema.Int) })),
);

export const readSequences = (run: Run) =>
  run.sql`SELECT name, next_value, max_value FROM number_sequences ORDER BY name`.pipe(
    Effect.flatMap(decodeSequences),
    Effect.orDie,
  );

/**
 * Move each series to one past the highest number it holds (never backwards), and no
 * further than one past its ceiling: a full series then refuses new numbers, which is
 * reported here rather than discovered by the first person to raise a document.
 */
export const advanceSequences = Effect.fn("OrderlineImport.sequences")(function* (run: Run) {
  const before = yield* readSequences(run);
  for (const series of SERIES) {
    const row = before.find((r) => r.name === series.name);
    if (!row) continue;
    const [max] = yield* run.sql.unsafe(series.query).pipe(Effect.flatMap(decodeMax), Effect.orDie);
    const highest = max?.n ?? null;
    if (highest === null || highest < row.next_value) continue;
    let next = highest + 1;
    if (row.max_value !== null && next > row.max_value + 1) {
      next = row.max_value + 1;
      warn(run, "Number series that are full", `${series.name} (last number ${row.max_value})`);
    }
    yield* run.sql`
      UPDATE number_sequences SET next_value = ${next}
      WHERE name = ${series.name} AND next_value < ${next}
    `.pipe(Effect.orDie);
  }
  for (const check of OUT_OF_RANGE) {
    const rows = yield* run.sql.unsafe(check.query).pipe(Effect.flatMap(decodeMax), Effect.orDie);
    for (const r of rows.slice(0, 50))
      warn(run, "Numbers outside RL One's ranges", `${check.label} ${r.n}`);
  }
  const after = yield* readSequences(run);
  return { before, after };
});

// ---- reconciliation --------------------------------------------------------------------
const Totals = Schema.Struct({
  label: Schema.String,
  value: Schema.Number,
});
export type Total = typeof Totals.Type;
const decodeTotals = Schema.decodeUnknownEffect(Schema.Array(Totals));

/**
 * Totals to compare with OrderlineBOX's own screens after a load: what is open, in stock,
 * and invoiced, counted over everything the import wrote.
 */
export const reconciliationTotals = (run: Run) =>
  run.sql`
    SELECT 'Customers' AS label, count(*)::float8 AS value FROM customers
    UNION ALL SELECT 'Suppliers', count(*)::float8 FROM suppliers
    UNION ALL SELECT 'Specs', count(*)::float8 FROM specs
    UNION ALL SELECT 'Open sales order lines', count(*)::float8
      FROM sales_order_lines WHERE status = 'open'
    UNION ALL SELECT 'Open sales order value', coalesce(sum(
        (l.quantity - l.despatched_qty) * l.price
        / coalesce(nullif((u.attributes ->> 'perValue')::numeric, 0), 1)), 0)::float8
      FROM sales_order_lines l
      LEFT JOIN reference_codes u ON u.kind = 'unit' AND u.code = l.price_unit_code
      WHERE l.status = 'open'
    UNION ALL SELECT 'Open jobs', count(*)::float8
      FROM works_orders WHERE status IN ('open', 'in_progress')
    UNION ALL SELECT 'Open purchase orders', count(*)::float8
      FROM purchase_orders WHERE status = 'open'
    UNION ALL SELECT 'Pallets in stock', count(*)::float8 FROM pallets WHERE quantity > 0
    UNION ALL SELECT 'Units in stock', coalesce(sum(quantity), 0)::float8 FROM pallets
    UNION ALL SELECT 'Stock value', coalesce(sum(quantity * unit_cost), 0)::float8 FROM pallets
    UNION ALL SELECT 'Invoices', count(*)::float8 FROM invoices
    UNION ALL SELECT 'Invoiced total', coalesce(sum(total), 0)::float8
      FROM invoices WHERE status <> 'void'
    UNION ALL SELECT 'Invoices awaiting issue', count(*)::float8
      FROM invoices WHERE status = 'pending'
    UNION ALL SELECT 'Invoices issued, not posted', count(*)::float8
      FROM invoices WHERE status = 'issued'
  `.pipe(Effect.flatMap(decodeTotals), Effect.orDie);
