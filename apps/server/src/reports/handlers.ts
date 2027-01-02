import { type OrderDueRow, OrderReportRpcs, type OutstandingOrderLine } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { PurchasingRepo } from "../purchasing/PurchasingRepo.ts";
import { blankBookLine } from "../purchasing/redact.ts";
import { eachOf, eachRowOf, withCosts, withPrices } from "../stock/redact.ts";
import { OrderReportRepo } from "./OrderReportRepo.ts";

const blankLine = (line: OutstandingOrderLine): OutstandingOrderLine => ({
  ...line,
  price: null,
  outstandingValue: null,
});
const blankDue = (row: OrderDueRow): OrderDueRow => ({ ...row, value: null });

export const OrderReportHandlers = OrderReportRpcs.toLayer(
  Effect.gen(function* () {
    const reports = yield* OrderReportRepo;
    return {
      outstandingOrdersReport: (input) =>
        reports.outstandingOrders(input).pipe(withPrices(eachOf(blankLine))),
      ordersDueAnalysis: (input) => reports.ordersDue(input).pipe(withPrices(eachRowOf(blankDue))),
      purchaseOrderReport: (input) =>
        reports.purchaseOrders(input).pipe(withCosts(eachOf(blankBookLine))),
    };
  }),
).pipe(Layer.provide(OrderReportRepo.layer), Layer.provide(PurchasingRepo.layer));
