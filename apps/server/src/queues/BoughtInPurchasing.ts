import {
  type ConfirmedBoughtInLine,
  type CurrentUser,
  InvalidState,
  type NewPurchaseOrderLine,
  type NotFound,
  type PurchaseOrder,
  type UnknownReference,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { PurchasingRepo } from "../purchasing/PurchasingRepo.ts";
import { holdNumbers } from "../shared/Sequences.ts";
import { QueueRepo } from "./QueueRepo.ts";

/**
 * Buying for bought-in order lines (docs/quote-to-invoice-gaps.md 3.8): the buyer picks lines
 * from the to-order list (`QueueRepo.boughtInToOrder`), and each becomes a back-to-back PO line
 * for its order line, priced from the supplier's price on file unless the buyer typed one.
 * One PO per supplier and sales order, since a back-to-back PO belongs to one order.
 */
export class BoughtInPurchasing extends Context.Service<
  BoughtInPurchasing,
  {
    readonly raise: (
      lines: ReadonlyArray<ConfirmedBoughtInLine>,
    ) => Effect.Effect<
      ReadonlyArray<PurchaseOrder>,
      NotFound | UnknownReference | InvalidState | ValidationFailed,
      CurrentUser
    >;
  }
>()("rl-one/queues/BoughtInPurchasing") {
  static readonly layer = Layer.effect(
    BoughtInPurchasing,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const queues = yield* QueueRepo;
      const purchasing = yield* PurchasingRepo;

      const raise = Effect.fn("BoughtInPurchasing.raise")(
        function* (lines: ReadonlyArray<ConfirmedBoughtInLine>) {
          yield* holdNumbers(sql, "purchase");
          const ids = lines.map((l) => l.salesOrderLineId);
          if (new Set(ids).size !== ids.length) {
            return yield* new ValidationFailed({ message: "an order line appears twice" });
          }
          // Lock the order lines so two buyers confirming at once cannot order one line twice.
          yield* sql`
            SELECT id FROM sales_order_lines WHERE id IN ${sql.in(ids)} ORDER BY id FOR UPDATE
          `.pipe(Effect.orDie);
          const current = new Map(
            (yield* queues.boughtInToOrder(ids)).map((l) => [l.salesOrderLineId, l]),
          );

          interface Group {
            readonly supplierCode: string;
            readonly orderNo: number;
            readonly lines: Array<NewPurchaseOrderLine>;
          }
          const groups = new Map<string, Group>();
          for (const line of lines) {
            const need = current.get(line.salesOrderLineId);
            if (!need) {
              return yield* new InvalidState({
                entity: "SalesOrderLine",
                key: String(line.salesOrderLineId),
                message:
                  "the line has nothing left to order: it is closed, not bought in, or already on order",
              });
            }
            const onFile = need.suppliers.find((s) => s.supplierCode === line.supplierCode);
            const price = line.price ?? onFile?.price ?? undefined;
            if (price === undefined) {
              return yield* new ValidationFailed({
                message: `enter a price for ${need.partNo} on order ${need.orderNo}/${need.lineNo}`,
              });
            }
            const key = `${line.supplierCode}/${need.orderNo}`;
            const group: Group = groups.get(key) ?? {
              supplierCode: line.supplierCode,
              orderNo: need.orderNo,
              lines: [],
            };
            const unitCode = line.unitCode ?? onFile?.unitCode;
            group.lines.push({
              partId: need.partId,
              description: need.description,
              quantity: line.quantity,
              price,
              ...(unitCode === undefined ? {} : { unitCode }),
              salesOrderLineId: need.salesOrderLineId,
              dueOn: line.dueOn ?? need.dueOn,
              ...(onFile?.packSize ? { packSize: onFile.packSize } : {}),
              ...(onFile?.supplierRef ? { supplierRef: onFile.supplierRef } : {}),
            });
            groups.set(key, group);
          }

          const orders: Array<PurchaseOrder> = [];
          for (const group of groups.values()) {
            orders.push(
              yield* purchasing
                .createPurchaseOrder({
                  type: "back_to_back",
                  category: "bought_in",
                  supplierCode: group.supplierCode,
                  salesOrderNo: group.orderNo,
                  lines: group.lines,
                })
                // Only stocked-product lines check the spec version.
                .pipe(Effect.catchTag("NotLatestSpecVersion", Effect.die)),
            );
          }
          return orders;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      return BoughtInPurchasing.of({ raise });
    }),
  );
}
