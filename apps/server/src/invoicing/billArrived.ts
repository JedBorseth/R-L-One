import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { settleReturnsTakenOff } from "../despatch/returnsToCredit.ts";
import { actorId } from "../shared/Actor.ts";
import type { InvoiceStore } from "./InvoiceStore.ts";
import { RAISED_QUANTITY } from "./InvoiceStore.ts";

const decodeBilled = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      invoiceNo: Schema.Int,
      lineId: Schema.Int,
      quantity: Schema.Number,
      raisedFor: Schema.Number,
      /** What it bills was set here, by an earlier receipt, and nobody has changed it since. */
      setByReceipt: Schema.Boolean,
      poNo: Schema.NullOr(Schema.Int),
      shipped: Schema.Number,
      arrived: Schema.Number,
      settled: Schema.Boolean,
    }),
  ),
);
const decodeLines = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

const round2 = (value: number) => Math.round(value * 100) / 100;

/** The order lines supplier order `poNo` was bought for. */
export const orderLinesOfPo = (sql: SqlClient.SqlClient, poNo: number) =>
  sql`
    SELECT DISTINCT sales_order_line_id AS id FROM purchase_order_lines
    WHERE po_no = ${poNo} AND sales_order_line_id IS NOT NULL
  `.pipe(
    Effect.flatMap(decodeLines),
    Effect.orDie,
    Effect.map((rows) => rows.map((row) => row.id)),
  );

/**
 * Bills drop-ships for what the supplier delivered (docs/sales.md, "Drop-ships"). Once the PO is
 * closed with less received than a BOL shipped direct, its pending invoice bills what arrived,
 * with the reason on its history; a receipt cancelled or booked since puts it right again. Never
 * more than was shipped, never raised above what a person lowered it to, and an issued invoice
 * stays: its BOL's delivery problem asks for the credit. With no receipt booked at all nothing
 * says less came, so nothing changes.
 */
export const billArrived = Effect.fn("invoicing.billArrived")(function* (
  sql: SqlClient.SqlClient,
  invoices: Pick<InvoiceStore["Service"], "lock" | "applyDeposits">,
  orderLineIds: ReadonlyArray<number>,
) {
  if (orderLineIds.length === 0) return;
  const read = (invoiceNo?: number) =>
    sql`
      SELECT i.invoice_no AS "invoiceNo", il.id AS "lineId", il.quantity::float8 AS quantity,
             ${sql.literal(RAISED_QUANTITY("il"))}::float8 AS "raisedFor",
             coalesce((SELECT a.by_receipt FROM invoice_amendments a
                       WHERE a.invoice_line_id = il.id AND a.field = 'quantity'
                       ORDER BY a.id DESC LIMIT 1), false) AS "setByReceipt",
             da.po_no AS "poNo", da.shipped::float8 AS shipped, da.arrived::float8 AS arrived,
             (da.received AND da.closed) AS settled
      FROM invoices i
      CROSS JOIN LATERAL direct_arrivals(i.despatch_no) da
      JOIN invoice_lines il ON il.invoice_id = i.id AND il.despatch_line_id = da.despatch_line_id
        AND NOT il.is_charge
      WHERE i.type = 'invoice' AND i.status = 'pending'
        AND i.despatch_no IN (SELECT dl.despatch_no FROM despatch_lines dl
                              WHERE dl.drop_ship
                                AND dl.sales_order_line_id IN ${sql.in(orderLineIds)})
        AND ${invoiceNo === undefined ? sql`true` : sql`i.invoice_no = ${invoiceNo}`}
      ORDER BY i.invoice_no, il.id
    `.pipe(Effect.flatMap(decodeBilled), Effect.orDie);

  for (const invoiceNo of new Set((yield* read()).map((row) => row.invoiceNo))) {
    const invoice = yield* invoices.lock(invoiceNo).pipe(Effect.orDie);
    // Issued meanwhile: what it bills stands.
    if (invoice.status !== "pending") continue;
    let changed = false;
    for (const line of yield* read(invoiceNo)) {
      const most = line.settled
        ? round2(Math.max(line.raisedFor - (line.shipped - line.arrived), 0))
        : line.raisedFor;
      const quantity = line.setByReceipt ? most : Math.min(line.quantity, most);
      if (quantity === line.quantity) continue;
      const reason = line.settled
        ? `PO ${line.poNo} was closed with ${line.arrived} of the ${line.shipped} shipped received`
        : "The supplier's delivery is open again: billed as shipped";
      yield* sql`
        INSERT INTO invoice_amendments (invoice_id, invoice_line_id, field, old_value, new_value,
                                        reason, amended_by, by_receipt)
        VALUES (${invoice.id}, ${line.lineId}, 'quantity', ${String(line.quantity)},
                ${String(quantity)}, ${reason}, ${yield* actorId}, true)
      `.pipe(Effect.orDie);
      // The goods as when the line was raised; `applyDeposits` works the tax out after.
      yield* sql`
        UPDATE invoice_lines l
        SET quantity = ${quantity}, goods_value = v.goods,
            tax_value = round(v.goods * l.tax_rate_pct / 100, 2)
        FROM (SELECT x.id, CASE WHEN ${quantity}::numeric = 0 THEN 0
                                ELSE round(priced_value(${quantity}::numeric, x.price,
                                                        x.price_unit_code)
                                           * (1 + x.plussage_pct / 100)
                                           * (1 - x.discount_pct / 100), 2) END AS goods
              FROM invoice_lines x WHERE x.id = ${line.lineId}) v
        WHERE l.id = v.id
      `.pipe(Effect.orDie);
      changed = true;
    }
    if (!changed) continue;
    yield* settleReturnsTakenOff(sql, invoice, false);
    yield* invoices.applyDeposits(invoice.id);
  }
});
