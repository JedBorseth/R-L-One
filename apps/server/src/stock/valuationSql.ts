import type { IsoDate } from "@rl-one/domain";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

/**
 * Each pallet's quantity, value and location at the end of day `asAt`, rebuilt from the ledger by
 * the day each movement happened, however late it was keyed.
 *
 * `no_cost_qty` is the quantity held at $0 that should have a cost. Trim, and empty pallets kept
 * from deliveries (their lots start with a `pallet_reuse`), are $0 on purpose and are not in it.
 */
export const palletsAsAt = (sql: SqlClient.SqlClient, asAt: IsoDate | Statement.Fragment) => sql`
  SELECT x.*, CASE WHEN x.qty > 0 AND x.val = 0 AND NOT xp.is_trim AND x.first_type <> 'pallet_reuse'
                   THEN x.qty ELSE 0 END AS no_cost_qty
  FROM (
    SELECT sm.pallet_id, sm.part_id, sum(sm.quantity_delta) AS qty,
           sum(sm.quantity_delta * sm.unit_cost) AS val,
           (array_agg(sm.type ORDER BY sm.id))[1] AS first_type,
           (array_agg(sm.location_code ORDER BY sm.moved_on DESC, sm.id DESC))[1]
             AS location_code
    FROM stock_movements sm
    WHERE sm.moved_on <= ${asAt}::date
    GROUP BY sm.pallet_id, sm.part_id
    HAVING sum(sm.quantity_delta) <> 0
  ) x JOIN parts xp ON xp.id = x.part_id
`;

/**
 * What documents dated after `asAt` and entered already do to the value, as a scalar subquery:
 * mostly BOLs dated ahead, below 0. 0 for a day gone by. `where` filters as it does the pallets of
 * `palletsAsAt`: `pa` is the movement, `p` its part.
 */
export const datedLater = (
  sql: SqlClient.SqlClient,
  asAt: IsoDate | Statement.Fragment,
  where: ReadonlyArray<Statement.Fragment>,
) => sql`(
  SELECT coalesce(round(sum(pa.quantity_delta * pa.unit_cost), 2), 0)::float8
  FROM stock_movements pa JOIN parts p ON p.id = pa.part_id
  WHERE pa.moved_on > ${asAt}::date AND ${asAt}::date >= current_date
    ${where.length > 0 ? sql`AND ${sql.and(where)}` : sql``}
)`;
