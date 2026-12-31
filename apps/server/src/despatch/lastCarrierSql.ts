import { type DeliveryMethod, LastCarrier } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

/**
 * The carrier order `orderNo`'s last BOL went by, to delivery address `addressId` (SQL
 * expressions), as domain `LastCarrier` JSON; null when that one did not go by a named carrier.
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

const decodeLast = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ last: Schema.NullOr(LastCarrier) })),
);

/**
 * `LAST_CARRIER` for a new BOL of `orderNos` to `addressId`: only when it is of one order, and
 * nobody said that it goes some other way than by carrier.
 */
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
  `.pipe(Effect.flatMap(decodeLast), Effect.orDie);
  return row?.last ?? null;
});
