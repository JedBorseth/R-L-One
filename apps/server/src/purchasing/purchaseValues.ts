import { LB_PER_TON } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

/**
 * SQL for a PO line's value, over `purchase_order_lines l`: per MSF of sheet area for board, per ton of
 * 2,000 lb for rolls, per unit per-value otherwise, less the line's discount. The same rule as `PurchasingRepo`.
 */
export const purchaseValueSql = (sql: SqlClient.SqlClient) => {
  const lineValue = sql`round(
    (CASE WHEN l.price_basis = 'per_msf' THEN l.quantity * l.sheet_ft2 / 1000 * l.price
          WHEN l.price_basis = 'per_ton' THEN l.quantity / ${LB_PER_TON}::numeric * l.price
          ELSE priced_value(l.quantity, l.price, l.unit_code) END)
    * (1 - l.discount_pct / 100), 2)`;
  /** A price for the lot: the line's value whatever the quantity, even none. */
  const isLot = sql`(l.price_basis = 'per_unit' AND priced_value(0, 1, l.unit_code) = 1)`;
  /** The value of `quantity` of the line, its share of the line's value. */
  const worthOf = (quantity: Statement.Fragment) =>
    sql`(CASE WHEN l.quantity > 0 THEN round(${lineValue} * ${quantity} / l.quantity, 2)
              ELSE 0 END)`;
  /** Sent back for credit, not to come again. */
  const creditedQty = sql`coalesce((
    SELECT sum(r.quantity) FROM supplier_returns r
    JOIN goods_receipt_lines rl ON rl.id = r.grn_line_id
    WHERE rl.po_line_id = l.id AND r.cancelled_at IS NULL
      AND NOT r.retain_stock AND NOT r.expect_replacement), 0)`;
  /** Of a complete line, what will never come. */
  const neverToCome = sql`(CASE WHEN l.status = 'complete'
    THEN greatest(l.quantity - l.received_qty - ${creditedQty}, 0) ELSE 0 END)`;
  /** What the first `quantity` of a lot are worth: never more than the lot. */
  const lotUpTo = (quantity: Statement.Fragment) =>
    worthOf(sql`least(greatest(${quantity}, 0), l.quantity)`);
  /**
   * What the goods from the `from`th to the `to`th of receipt line `grnLineId` are worth. Each
   * receipt of a lot takes the running total after it less the total before it, and the last one
   * what never came, so the receipts add up to the one sum the lot is owed.
   */
  const receiptWorth = (
    grnLineId: Statement.Fragment,
    from: Statement.Fragment,
    to: Statement.Fragment,
  ) => sql`(CASE WHEN ${isLot} THEN (
      SELECT CASE WHEN n.net > 0
                  THEN round(w.value * ${to} / n.net, 2) - round(w.value * ${from} / n.net, 2)
                  ELSE ${worthOf(sql`(${to} - ${from})`)} END
      FROM (
        SELECT coalesce(sum(o.net) FILTER (WHERE o.id = ${grnLineId}), 0) AS net,
               coalesce(sum(o.net) FILTER (WHERE o.id > ${grnLineId}), 0) AS later
        FROM (
          SELECT ol.id, ol.quantity - coalesce((
                   SELECT sum(r.quantity) FROM supplier_returns r
                   WHERE r.grn_line_id = ol.id AND NOT r.retain_stock
                     AND r.cancelled_at IS NULL), 0) AS net
          FROM goods_receipt_lines ol JOIN goods_receipts og ON og.grn_no = ol.grn_no
          WHERE ol.po_line_id = l.id AND og.cancelled_at IS NULL) o) n
      CROSS JOIN LATERAL (
        SELECT ${lotUpTo(sql`(l.received_qty - n.later
                               + CASE WHEN n.later = 0 THEN ${neverToCome} ELSE 0 END)`)}
               - ${lotUpTo(sql`(l.received_qty - n.later - n.net)`)} AS value) w)
    ELSE ${worthOf(sql`(${to} - ${from})`)} END)`;
  /** What everything received on the line is worth. */
  const receivedValue = sql`(CASE WHEN ${isLot} AND l.received_qty > 0
    THEN ${lotUpTo(sql`(l.received_qty + ${neverToCome})`)}
    ELSE ${worthOf(sql`l.received_qty`)} END)`;
  /** One unit's cost, to 8 decimals: a small part's is a fraction of a cent. */
  const unitCost = sql`(CASE WHEN l.quantity > 0 THEN round(${lineValue} / l.quantity, 8)
                             ELSE 0 END)`;
  return { lineValue, isLot, creditedQty, worthOf, receiptWorth, receivedValue, unitCost };
};

const decodeAreas = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ ft2: Schema.Number })));

/**
 * The board already on a PO, ft², for a supplier whose price breaks count the whole order. A
 * line's sheet area is its part's own, unrounded, unless it was given another: the stored one is
 * rounded, and an order exactly on a break would miss it.
 */
export const boardFt2OnOrder = (sql: SqlClient.SqlClient, poNo: number) =>
  sql`
    SELECT coalesce(sum(l.quantity * coalesce(own.ft2, l.sheet_ft2)), 0)::float8 AS ft2
    FROM purchase_order_lines l
    LEFT JOIN LATERAL (
      SELECT a.ft2 FROM parts p,
             LATERAL (SELECT p.deckle_16ths::numeric * p.chop_16ths / 256 / 144 AS ft2) a
      WHERE p.id = l.part_id AND round(a.ft2, 4) = round(l.sheet_ft2, 4)
    ) own ON true
    WHERE l.po_no = ${poNo} AND l.price_basis = 'per_msf' AND l.status <> 'cancelled'
  `.pipe(
    Effect.flatMap(decodeAreas),
    Effect.orDie,
    Effect.map((rows) => rows[0]?.ft2 ?? 0),
  );
