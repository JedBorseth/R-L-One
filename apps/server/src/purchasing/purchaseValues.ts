import { LB_PER_TON } from "@rl-one/domain";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

/**
 * SQL for a PO line's value, over `purchase_order_lines l`: per MSF of sheet area for board, per ton of 2,000 lb for rolls, per unit
 * per-value otherwise, less the line's discount. The same rule as `PurchasingRepo`.
 */
export const purchaseValueSql = (sql: SqlClient.SqlClient) => {
  const lineValue = sql`round(
    (CASE WHEN l.price_basis = 'per_msf' THEN l.quantity * l.sheet_ft2 / 1000 * l.price
          WHEN l.price_basis = 'per_ton' THEN l.quantity / ${LB_PER_TON}::numeric * l.price
          ELSE priced_value(l.quantity, l.price, l.unit_code) END)
    * (1 - l.discount_pct / 100), 2)`;
  /** The value of `quantity` of the line, its share of the line's value. */
  const worthOf = (quantity: Statement.Fragment) =>
    sql`(CASE WHEN l.quantity > 0 THEN round(${lineValue} * ${quantity} / l.quantity, 2)
              ELSE 0 END)`;
  /** One unit's cost, to 4 decimals. */
  const unitCost = sql`(CASE WHEN l.quantity > 0 THEN round(${lineValue} / l.quantity, 4)
                             ELSE 0 END)`;
  return { lineValue, worthOf, unitCost };
};
