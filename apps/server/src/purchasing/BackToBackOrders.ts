import {
  BackToBackLineRefused,
  BackToBackOrder,
  type EnterBackToBackOrderInput,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as SqlClient from "effect/sql/SqlClient";
import { OrderEntry } from "../sales/OrderEntry.ts";
import { atomic, rowsOf } from "../shared/rows.ts";
import { holdNumbers } from "../shared/Sequences.ts";
import { PurchasingRepo } from "./PurchasingRepo.ts";

const readJobs = rowsOf({ lineId: Schema.Int, woNo: Schema.Int });
/**
 * Back-to-back orders (OrderlineBOX `PCKt018`): the customer's sales order and the supplier's
 * back-to-back PO (40xxx) for the same items, entered together. Sales line n is bought on PO
 * line n. A line that gets a job hands it to the PO, as buying a line whole does: the job comes
 * off the plan and completes when the goods are in.
 */
export class BackToBackOrders extends Context.Service<BackToBackOrders>()(
  "rl-one/purchasing/BackToBackOrders",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const entry = yield* OrderEntry;
      const purchasing = yield* PurchasingRepo;

      const enter = Effect.fn("BackToBackOrders.enter")(function* (
        input: EnterBackToBackOrderInput,
      ) {
        yield* holdNumbers(sql, "sales_order", "job", "purchase");
        const salesLine = ({ sellPrice, ...line }: (typeof input.lines)[number]) => ({
          ...Struct.pick(line, [
            "specNo",
            "versionNo",
            "quantity",
            "dueOn",
            "customerPo",
            "description",
          ]),
          ...(sellPrice === undefined ? {} : { price: sellPrice }),
        });
        const [first, ...rest] = input.lines;
        const order = yield* entry
          .enter({
            ...Struct.pick(input, ["customerCode", "customerPo", "orderDate"]),
            deliveryAddressId: input.deliveryAddressId ?? null,
            lines: [salesLine(first), ...rest.map(salesLine)],
          })
          .pipe(
            Effect.catchTag("OrderLineRefused", (e) =>
              Effect.fail(new BackToBackLineRefused({ line: e.line, message: e.message })),
            ),
          );
        const lines = [...order.lines].sort((a, b) => a.lineNo - b.lineNo);
        const jobs = yield* sql`
            SELECT sales_order_line_id AS "lineId", wo_no AS "woNo" FROM works_orders
            WHERE sales_order_line_id IN ${sql.in(lines.map((l) => l.id))}
              AND status <> 'cancelled'
          `.pipe(readJobs);
        const jobOf = new Map(jobs.map((j) => [j.lineId, j.woNo]));
        const purchaseOrder = yield* purchasing
          .createPurchaseOrder({
            type: "back_to_back",
            ...Struct.pick(input, ["supplierCode", "notes", "orderDate"]),
            salesOrderNo: order.orderNo,
            // Delivered to the customer, the PO goes wherever the order goes.
            deliverTo: input.deliverTo ?? "company",
            lines: input.lines.map((l, index) => {
              const soLine = lines[index]!;
              const woNo = jobOf.get(soLine.id);
              return {
                salesOrderLineId: soLine.id,
                ...Struct.pick(l, ["quantity", "unitCode", "supplierRef"]),
                dueOn: l.requiredBy ?? l.dueOn,
                ...(l.supplierPrice === undefined ? {} : { price: l.supplierPrice }),
                ...(woNo === undefined ? {} : { worksOrderNo: woNo }),
              };
            }),
          })
          .pipe(Effect.catchTag("NotLatestSpecVersion", Effect.die));
        return new BackToBackOrder({ salesOrderNo: order.orderNo, purchaseOrder });
      }, atomic(sql));

      return { enter };
    }),
  },
) {
  static readonly layer = Layer.effect(BackToBackOrders, BackToBackOrders.make);
}
