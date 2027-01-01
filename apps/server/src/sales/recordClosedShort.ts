import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";

const decodeShort = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ ordered: Schema.Number, short: Schema.Number })),
);

const inCanada = (quantity: number) => quantity.toLocaleString("en-CA");

/**
 * Writes "Closed 200 short of 1,000" in an order line's changes, however it was closed: from the
 * order, or on the BOL that shipped the last of it. Call it once the line's shipped quantity is up
 * to date and before its job is closed. Joins the caller's transaction; a line that shipped in full
 * gets nothing.
 */
export const recordClosedShort = Effect.fn("recordClosedShort")(function* (
  sql: SqlClient.SqlClient,
  lineId: number,
) {
  const [line] = yield* sql`
    SELECT quantity::float8 AS ordered, (quantity - despatched_qty)::float8 AS short
    FROM sales_order_lines WHERE id = ${lineId}
  `.pipe(Effect.flatMap(decodeShort), Effect.orDie);
  if (!line || line.short <= 0) return;
  yield* sql`
    INSERT INTO sales_order_line_amendments (
      sales_order_line_id, amended_by, old_quantity, new_quantity, old_due_on, new_due_on,
      old_price, new_price, price_option, old_cost_price, new_cost_price, wo_no, note)
    SELECT l.id, ${yield* actorId}, l.quantity, l.quantity, l.due_on, l.due_on,
           l.price, l.price, 'keep', l.cost_price, l.cost_price,
           (SELECT w.wo_no FROM works_orders w
            WHERE w.sales_order_line_id = l.id AND w.status <> 'cancelled'),
           ${`Closed ${inCanada(line.short)} short of ${inCanada(line.ordered)}`}
    FROM sales_order_lines l WHERE l.id = ${lineId}
  `.pipe(Effect.orDie);
});
