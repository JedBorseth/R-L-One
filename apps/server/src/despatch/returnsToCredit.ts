import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";

/**
 * Whether customer return `r` still waits for accounts: it counts, no live credit note is on it,
 * and nobody has said it needs none. The one definition behind the "Returns to credit" queue, the
 * returns list's Not credited filter, the delivery problem it leaves open and the invoices' warning.
 */
export const RETURN_TO_CREDIT = (r: string) => `(
  ${r}.cancelled_at IS NULL AND ${r}.no_credit_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM invoices rcn
                  WHERE rcn.id = ${r}.credit_note_id AND rcn.status <> 'void'))`;

/**
 * `InvoiceSummary.returnsToCredit` of invoice `i`: returns of the goods it bills, and, when this
 * invoice bills an order line a return reopened ("Ship them again"), that earlier return, whose
 * customer pays for the goods twice until it is credited.
 */
export const INVOICE_RETURNS_JSON = `
  CASE WHEN i.type = 'invoice' AND i.status <> 'void' AND i.despatch_no IS NOT NULL THEN (
    SELECT coalesce(json_agg(json_build_object(
             'returnNo', wr.id, 'despatchNo', wr.despatch_no,
             'billedAgain', wr.despatch_no <> i.despatch_no) ORDER BY wr.id), '[]'::json)
    FROM customer_returns wr
    WHERE ${RETURN_TO_CREDIT("wr")}
      AND (wr.despatch_no = i.despatch_no
           OR (wr.reopen_lines AND wr.customer_code = i.customer_code
               AND EXISTS (SELECT 1 FROM despatch_notes wd
                           WHERE wd.despatch_no = i.despatch_no AND wd.created_at > wr.created_at)
               AND EXISTS (SELECT 1 FROM invoices wi
                           WHERE wi.despatch_no = wr.despatch_no AND wi.status <> 'void')
               AND EXISTS (SELECT 1 FROM customer_return_lines wl
                           JOIN invoice_lines il2 ON il2.sales_order_line_id = wl.sales_order_line_id
                           WHERE wl.return_id = wr.id AND il2.invoice_id = i.id
                             AND NOT il2.is_charge)))
  ) ELSE '[]'::json END`;

/**
 * SQL: how many of invoice line `l`'s goods are left to bill once its returns are off it: those
 * still to credit, and those already taken off this invoice. Null with none. Each comes off what
 * the line billed when it was recorded, so a quantity lowered before for something else is not
 * taken for it. `upTo` (SQL, a return number) counts the returns up to that one alone.
 */
export const KEPT_QUANTITY = (l: string, upTo = "NULL::integer") => {
  const counts = (r: string) => `${r}.despatch_line_id = ${l}.despatch_line_id
    AND (${upTo} IS NULL OR ${r}r.id <= ${upTo})
    AND (${RETURN_TO_CREDIT(`${r}r`)}
         OR (${r}r.cancelled_at IS NULL AND ${r}r.taken_off_invoice_id = ${l}.invoice_id))`;
  return `
  (SELECT CASE WHEN count(*) > 0 THEN greatest(0, min(
     coalesce((SELECT a.old_value::numeric FROM invoice_amendments a
               WHERE a.invoice_id = ${l}.invoice_id AND a.invoice_line_id = ${l}.id
                 AND a.field = 'quantity' AND a.amended_at >= kr.created_at
               ORDER BY a.id LIMIT 1), ${l}.quantity)
     - (SELECT sum(n.quantity) FROM customer_return_lines n
        JOIN customer_returns nr ON nr.id = n.return_id
        WHERE nr.id >= kr.id AND ${counts("n")}))) END
   FROM customer_return_lines k JOIN customer_returns kr ON kr.id = k.return_id
   WHERE NOT ${l}.is_charge AND ${counts("k")})`;
};

const decodeReturns = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, takenOff: Schema.Boolean, off: Schema.Boolean })),
);

/**
 * Settle the returns whose goods an invoice no longer bills, after a quantity on it changed, and put
 * back on the returns to credit those it bills again: nobody credits them a second time, nor
 * forgets them. Oldest first, each as a whole. Once the invoice is issued (`issued`) a return is
 * credited, not taken off, so then they are only put back.
 */
export const settleReturnsTakenOff = (
  sql: SqlClient.SqlClient,
  invoice: { readonly id: number; readonly invoiceNo: number },
  issued: boolean,
) =>
  Effect.gen(function* () {
    const returns = yield* sql`
      SELECT r.id, r.taken_off_invoice_id IS NOT NULL AS "takenOff",
             NOT EXISTS (
               SELECT 1 FROM customer_return_lines rl
               LEFT JOIN invoice_lines il ON il.invoice_id = i.id
                 AND il.despatch_line_id = rl.despatch_line_id AND NOT il.is_charge
               WHERE rl.return_id = r.id
                 AND (il.id IS NULL OR il.quantity > ${sql.literal(KEPT_QUANTITY("il", "r.id"))})
             ) AS off
      FROM customer_returns r JOIN invoices i ON i.despatch_no = r.despatch_no
      WHERE i.id = ${invoice.id} AND r.cancelled_at IS NULL
        AND (${sql.literal(RETURN_TO_CREDIT("r"))} OR r.taken_off_invoice_id = i.id)
      ORDER BY r.id
      FOR UPDATE OF r
    `.pipe(Effect.flatMap(decodeReturns), Effect.orDie);
    const settled = issued ? [] : returns.filter((r) => r.off && !r.takenOff).map((r) => r.id);
    const billed = returns.filter((r) => !r.off && r.takenOff).map((r) => r.id);
    if (settled.length > 0) {
      yield* sql`
        UPDATE customer_returns
        SET no_credit_reason = ${`Taken off invoice ${invoice.invoiceNo} before issue`},
            no_credit_by = ${yield* actorId}, no_credit_at = now(),
            taken_off_invoice_id = ${invoice.id}
        WHERE id IN ${sql.in(settled)}
      `.pipe(Effect.orDie);
    }
    if (billed.length > 0) {
      yield* sql`
        UPDATE customer_returns
        SET no_credit_reason = '', no_credit_by = NULL, no_credit_at = NULL,
            taken_off_invoice_id = NULL
        WHERE id IN ${sql.in(billed)}
      `.pipe(Effect.orDie);
    }
  });
