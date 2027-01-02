import { type DeliveryMethod, LastCarrier } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { rowsOf } from "../shared/rows.ts";

/**
 * The carrier order `orderNo`'s last BOL to `addressId` went by (both SQL), as `LastCarrier` JSON;
 * null when it did not go by a named one.
 */
export const LAST_CARRIER = (orderNo: string, addressId: string) => `(
  SELECT CASE WHEN x.delivery_method = 'carrier' AND btrim(x.haulier) <> ''
              THEN json_build_object('carrierName', x.haulier, 'freightBillTo', x.freight_bill_to,
                                     'freightClass', x.freight_class,
                                     'freightTerms', x.freight_terms) END
  FROM (
    SELECT ln.* FROM despatch_notes ln
    JOIN despatch_lines ll ON ll.despatch_no = ln.despatch_no
    JOIN sales_order_lines ls ON ls.id = ll.sales_order_line_id
    WHERE ls.order_no = ${orderNo} AND ln.status <> 'cancelled'
      AND ln.delivery_address_id IS NOT DISTINCT FROM ${addressId}
    ORDER BY ln.despatch_no DESC LIMIT 1) x)`;

const readLast = rowsOf({ last: Schema.NullOr(LastCarrier) });

/** Only for a BOL of one order, when nobody said that it goes some other way. */
export const lastCarrierFor = Effect.fn("lastCarrierFor")(function* (
  sql: SqlClient.SqlClient,
  orderNos: ReadonlyArray<number>,
  addressId: number | null,
  method: DeliveryMethod | undefined,
) {
  const [orderNo, another] = [...new Set(orderNos)];
  if (orderNo === undefined || another !== undefined) return null;
  if (method !== undefined && method !== "carrier") return null;
  const [row] = yield* sql`
    SELECT ${sql.literal(LAST_CARRIER("o.no", "o.address"))} AS last
    FROM (SELECT ${orderNo}::int AS no, ${addressId}::int AS address) o
  `.pipe(readLast);
  return row?.last ?? null;
});
