import { ValidationFailed } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";

interface PoLine {
  readonly id: number;
  readonly orderNo: number;
  readonly lineNo: number;
  /** The line's own PO, else its order's. */
  readonly customerPo: string;
}

/**
 * The customer's PO, keyed while shipping (PCKt009 `custorder`) on order lines that have none:
 * saved on each line (and on an order of one line), so the BOL and its invoice carry it. A line that has a PO keeps it;
 * changing one is done on the order. Returns the lines with their PO as it now is.
 *
 * Call it inside the shipment's transaction, once the lines are known to be the customer's.
 */
export const fillCustomerPo = Effect.fn("fillCustomerPo")(function* <Line extends PoLine>(
  sql: SqlClient.SqlClient,
  lines: ReadonlyArray<Line>,
  requests: ReadonlyArray<{
    readonly salesOrderLineId: number;
    readonly customerPo?: string | undefined;
  }>,
) {
  const keyed = new Map<number, string>();
  for (const request of requests) {
    const customerPo = request.customerPo?.trim() ?? "";
    const line = lines.find((l) => l.id === request.salesOrderLineId);
    if (customerPo === "" || !line || line.customerPo.trim() === customerPo) continue;
    if (line.customerPo.trim() !== "") {
      return yield* new ValidationFailed({
        message: `Order line ${line.orderNo}/${line.lineNo} already has customer PO ${line.customerPo}: change it on the order`,
      });
    }
    keyed.set(line.id, customerPo);
    yield* sql`
      UPDATE sales_order_lines SET customer_po = ${customerPo} WHERE id = ${line.id}
    `.pipe(Effect.orDie);
    // An order of one line has one PO: put it on the order too, where the order list finds it.
    yield* sql`
      UPDATE sales_orders so SET customer_po = ${customerPo}, updated_at = now()
      WHERE so.order_no = ${line.orderNo} AND so.customer_po = ''
        AND NOT EXISTS (SELECT 1 FROM sales_order_lines other
                        WHERE other.order_no = so.order_no AND other.id <> ${line.id}
                          AND other.status <> 'cancelled')
    `.pipe(Effect.orDie);
  }
  return lines.map((line) => {
    const customerPo = keyed.get(line.id);
    return customerPo === undefined ? line : { ...line, customerPo };
  });
});
