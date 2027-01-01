import { InvalidState } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { RETURN_TO_CREDIT } from "../despatch/returnsToCredit.ts";
import { CAME_BACK, COST_SHIPPED } from "../shared/GoodsBack.ts";
import { cents } from "./creditValues.ts";

const decodeShipped = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      invoiceLineId: Schema.Int,
      /** The BOL line it bills; null for a manual invoice's. */
      despatchLineId: Schema.NullOr(Schema.Int),
      despatchNo: Schema.NullOr(Schema.Int),
      shipped: Schema.Number,
      back: Schema.Number,
      /** A return that took some of them back already, and waits for its credit note. */
      returnNo: Schema.NullOr(Schema.Int),
      cost: Schema.Number,
    }),
  ),
);

/** A quantity of an invoice line that a credit note says came back, into stock or to scrap. */
export interface GoodsCredited {
  readonly invoiceLineId: number;
  readonly lineNo: number;
  readonly quantity: number;
}

/**
 * Holds the BOL an invoice bills, as recording a return on it does, so a credit note and a return
 * can't both take the last of its goods back. Before the invoice is locked, as a BOL's cancelling
 * locks them in that order.
 */
export const holdShipment = (sql: SqlClient.SqlClient, invoiceNo: number) =>
  sql`
    SELECT despatch_no FROM despatch_notes
    WHERE despatch_no = (SELECT despatch_no FROM invoices WHERE invoice_no = ${invoiceNo})
    FOR UPDATE
  `.pipe(Effect.asVoid, Effect.orDie);

/**
 * Checks that the goods a credit note takes back can still be out there, and answers with what each
 * line's cost when they left, by invoice line: no more comes back of a BOL than it shipped, its
 * returns included (`CAME_BACK`), and goods a return took back are credited from that return.
 * `exceptCreditId` is the credit note being amended.
 */
export const goodsOnCredit = Effect.fn("goodsOnCredit")(function* (
  sql: SqlClient.SqlClient,
  invoiceNo: number,
  goods: ReadonlyArray<GoodsCredited>,
  exceptCreditId: number | null = null,
) {
  if (goods.length === 0) return new Map<number, number>();
  const except = exceptCreditId === null ? "NULL::integer" : String(exceptCreditId);
  const rows = yield* sql`
    SELECT bl.id AS "invoiceLineId", dl.id AS "despatchLineId", dl.despatch_no AS "despatchNo",
           coalesce(dl.quantity, 0)::float8 AS shipped,
           ${sql.literal(CAME_BACK("dl", except))}::float8 AS back,
           (SELECT min(r.id) FROM customer_returns r
            JOIN customer_return_lines rl ON rl.return_id = r.id
            WHERE rl.despatch_line_id = dl.id AND ${sql.literal(RETURN_TO_CREDIT("r"))})
             AS "returnNo",
           -- A manual invoice's goods left on the pallets it took them from.
           coalesce(${sql.literal(COST_SHIPPED("dl"))},
                    (SELECT sum(ilp.quantity * p.unit_cost) / nullif(sum(ilp.quantity), 0)
                     FROM invoice_line_pallets ilp JOIN pallets p ON p.id = ilp.pallet_id
                     WHERE ilp.invoice_line_id = bl.id),
                    bl.cost_price)::float8 AS cost
    FROM invoice_lines bl LEFT JOIN despatch_lines dl ON dl.id = bl.despatch_line_id
    WHERE bl.id IN ${sql.in(goods.map((g) => g.invoiceLineId))}
  `.pipe(Effect.flatMap(decodeShipped), Effect.orDie);
  const byLine = new Map(rows.map((row) => [row.invoiceLineId, row]));
  const taking = new Map<number, number>();
  for (const line of goods) {
    const row = byLine.get(line.invoiceLineId);
    if (!row || row.despatchLineId === null) continue;
    const refuse = (message: string) =>
      new InvalidState({
        entity: "Invoice",
        key: String(invoiceNo),
        message: `Line ${line.lineNo}: ${message}`,
      });
    const already = cents(row.back) + (taking.get(row.despatchLineId) ?? 0);
    const left = Math.max(0, cents(row.shipped) - already);
    if (row.returnNo !== null) {
      return yield* refuse(
        `return ${row.returnNo} already took goods back on BOL ${row.despatchNo} and is not credited yet. Credit it from the return, or answer Not returned`,
      );
    }
    if (cents(line.quantity) > left) {
      return yield* refuse(
        `BOL ${row.despatchNo} shipped ${row.shipped} and ${already / 100} came back already, so ${left === 0 ? "no more" : `only ${left / 100} more`} can`,
      );
    }
    taking.set(row.despatchLineId, (taking.get(row.despatchLineId) ?? 0) + cents(line.quantity));
  }
  return new Map(rows.map((row) => [row.invoiceLineId, row.cost]));
});
