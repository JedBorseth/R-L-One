import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

/**
 * A sales line's new quantity flows to its back-to-back PO line (OrderlineBOX copies the order
 * quantity to the PO) when the caller did not say which PO lines to change: every open
 * back-to-back line bought for it that still orders the sales line's old quantity takes the new
 * one, unless goods have been received on it or its PO was printed and is locked. A line
 * ordered in other terms (a LOT, a pack size) is left for the buyer. Joins the caller's
 * transaction.
 */
export const followSalesLineQuantity = Effect.fn("Purchasing.followSalesLineQuantity")(function* (
  sql: SqlClient.SqlClient,
  input: { readonly salesOrderLineId: number; readonly from: number; readonly to: number },
) {
  if (input.from === input.to) return;
  yield* sql`
      WITH changed AS (
        UPDATE purchase_order_lines pl SET quantity = ${input.to}
        FROM purchase_orders po
        WHERE po.po_no = pl.po_no AND po.type = 'back_to_back'
          AND pl.sales_order_line_id = ${input.salesOrderLineId}
          AND pl.status = 'open' AND pl.received_qty = 0 AND po.printed_at IS NULL
          AND pl.quantity = ${input.from}
        RETURNING pl.po_no
      )
      UPDATE purchase_orders SET updated_at = now()
      WHERE po_no IN (SELECT po_no FROM changed)
    `;
}, Effect.orDie);
