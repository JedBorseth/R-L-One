import {
  BackToBackLineRefused,
  BackToBackOrder,
  type CurrentUser,
  type EnterBackToBackOrderInput,
  type InvalidState,
  type NotFound,
  type UnknownReference,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { OrderEntry } from "../sales/OrderEntry.ts";
import { PurchasingRepo } from "./PurchasingRepo.ts";

const JobRow = Schema.Struct({ lineId: Schema.Int, woNo: Schema.Int });
const decodeJobs = Schema.decodeUnknownEffect(Schema.Array(JobRow));

/**
 * Back-to-back orders (OrderlineBOX `PCKt018`): the customer's sales order and the supplier's
 * back-to-back PO (40xxx) for the same items, entered together. Sales line n is bought on PO
 * line n. A line that gets a job hands it to the PO, as buying a line whole does: the job comes
 * off the plan and completes when the goods are in.
 */
export class BackToBackOrders extends Context.Service<
  BackToBackOrders,
  {
    readonly enter: (
      input: EnterBackToBackOrderInput,
    ) => Effect.Effect<
      BackToBackOrder,
      NotFound | UnknownReference | InvalidState | ValidationFailed | BackToBackLineRefused,
      CurrentUser
    >;
  }
>()("rl-one/purchasing/BackToBackOrders") {
  static readonly layer = Layer.effect(
    BackToBackOrders,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const entry = yield* OrderEntry;
      const purchasing = yield* PurchasingRepo;

      const enter = Effect.fn("BackToBackOrders.enter")(function* (
        input: EnterBackToBackOrderInput,
      ) {
        return yield* Effect.gen(function* () {
          const deliverTo = input.deliverTo ?? "company";
          const deliveryAddressId = input.deliveryAddressId ?? null;
          if (deliverTo === "customer" && deliveryAddressId === null) {
            return yield* new ValidationFailed({
              message:
                "Delivering straight to the customer needs one of the customer's delivery addresses",
            });
          }
          const salesLines = input.lines.map((l) => ({
            specNo: l.specNo,
            ...(l.versionNo === undefined ? {} : { versionNo: l.versionNo }),
            quantity: l.quantity,
            ...(l.sellPrice === undefined ? {} : { price: l.sellPrice }),
            dueOn: l.dueOn,
            ...(l.customerPo === undefined ? {} : { customerPo: l.customerPo }),
            ...(l.description === undefined ? {} : { description: l.description }),
          }));
          const order = yield* entry
            .enter({
              customerCode: input.customerCode,
              ...(input.customerPo === undefined ? {} : { customerPo: input.customerPo }),
              ...(input.orderDate === undefined ? {} : { orderDate: input.orderDate }),
              deliveryAddressId,
              lines: [salesLines[0]!, ...salesLines.slice(1)],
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
          `.pipe(Effect.flatMap(decodeJobs), Effect.orDie);
          const jobOf = new Map(jobs.map((j) => [j.lineId, j.woNo]));
          const purchaseOrder = yield* purchasing
            .createPurchaseOrder({
              type: "back_to_back",
              supplierCode: input.supplierCode,
              salesOrderNo: order.orderNo,
              deliverTo,
              ...(deliverTo === "customer" && deliveryAddressId !== null
                ? { customerDeliveryAddressId: deliveryAddressId }
                : {}),
              ...(input.notes === undefined ? {} : { notes: input.notes }),
              ...(input.orderDate === undefined ? {} : { orderDate: input.orderDate }),
              lines: input.lines.map((l, index) => {
                const soLine = lines[index]!;
                const woNo = jobOf.get(soLine.id);
                return {
                  salesOrderLineId: soLine.id,
                  quantity: l.quantity,
                  dueOn: l.requiredBy ?? l.dueOn,
                  ...(l.supplierPrice === undefined ? {} : { price: l.supplierPrice }),
                  ...(l.unitCode === undefined ? {} : { unitCode: l.unitCode }),
                  ...(l.supplierRef === undefined ? {} : { supplierRef: l.supplierRef }),
                  ...(woNo === undefined ? {} : { worksOrderNo: woNo }),
                };
              }),
            })
            .pipe(Effect.catchTag("NotLatestSpecVersion", Effect.die));
          return new BackToBackOrder({ salesOrderNo: order.orderNo, purchaseOrder });
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
      });

      return BackToBackOrders.of({ enter });
    }),
  );
}
