import { SalesOrderRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ProductionCalendar } from "../production/Calendar.ts";
import { JobFactory } from "../production/JobFactory.ts";
import { SalesOrderRepo } from "./SalesOrderRepo.ts";

/** Sales order services; require a `SqlClient` and the shared services. */
export const SalesOrderLive = SalesOrderRepo.layer.pipe(
  Layer.provide(JobFactory.layer),
  Layer.provide(ProductionCalendar.layer),
);

export const SalesOrderHandlers = SalesOrderRpcs.toLayer(
  Effect.gen(function* () {
    const orders = yield* SalesOrderRepo;
    return {
      listSalesOrders: (input) => orders.list(input),
      listOrderLines: (input) => orders.listLines(input),
      getSalesOrder: ({ orderNo }) => orders.get(orderNo),
      createOrderFromSpec: (input) => orders.createFromSpec(input),
      addOrderLine: (input) => orders.addLine(input),
      updateSalesOrder: (input) => orders.updateOrder(input),
      updateOrderLine: (input) => orders.updateLine(input),
      cancelOrderLine: ({ lineId }) => orders.cancelLine(lineId),
      setOrderCharges: (input) => orders.setCharges(input),
    };
  }),
).pipe(Layer.provide(SalesOrderLive));
