import { SalesOrderRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { JobFactory } from "../production/JobFactory.ts";
import { KitJobs } from "../production/KitJobs.ts";
import { AcknowledgementRepo } from "./AcknowledgementRepo.ts";
import { OrderLineAmendments } from "./OrderLineAmendments.ts";
import { SalesOrderRepo } from "./SalesOrderRepo.ts";

/** Sales order services; require a `SqlClient` and the shared services. */
export const SalesOrderLive = SalesOrderRepo.layer.pipe(
  Layer.provideMerge(OrderLineAmendments.layer),
  Layer.provide(KitJobs.layer),
  Layer.provide(JobFactory.layer),
);

export const SalesOrderHandlers = SalesOrderRpcs.toLayer(
  Effect.gen(function* () {
    const orders = yield* SalesOrderRepo;
    const amendments = yield* OrderLineAmendments;
    const acknowledgements = yield* AcknowledgementRepo;
    return {
      listSalesOrders: (input) => orders.list(input),
      listOrderLines: (input) => orders.listLines(input),
      getSalesOrder: ({ orderNo }) => orders.get(orderNo),
      createOrderFromSpec: (input) => orders.createFromSpec(input),
      addOrderLine: (input) => orders.addLine(input),
      updateSalesOrder: (input) => orders.updateOrder(input),
      updateOrderLine: (input) => orders.updateLine(input),
      previewOrderLineAmendment: (input) => amendments.preview(input),
      amendOrderLine: (input) =>
        amendments
          .amend(input)
          .pipe(Effect.flatMap((orderNo) => Effect.orDie(orders.get(orderNo)))),
      cancelOrderLine: ({ lineId }) => orders.cancelLine(lineId),
      setOrderCharges: (input) => orders.setCharges(input),
      rollBackOrderLinePrices: (input) => orders.rollBackPrices(input),
      getOrderAcknowledgement: ({ orderNo }) => acknowledgements.get(orderNo),
      markOrderAcknowledgementSent: ({ orderNo }) => acknowledgements.markSent(orderNo),
    };
  }),
).pipe(Layer.provide(Layer.merge(SalesOrderLive, AcknowledgementRepo.layer)));
