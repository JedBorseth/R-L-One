import { CurrentUser, OrderReportRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { PurchasingRepo } from "../purchasing/PurchasingRepo.ts";
import { blankBookLine } from "../purchasing/redact.ts";
import { eachOf, withCosts } from "../stock/redact.ts";
import { OrderReportRepo } from "./OrderReportRepo.ts";

/** The order book reports: selling values need `prices.view`, PO values `costs.view`. */
export const OrderReportHandlers = OrderReportRpcs.toLayer(
  Effect.gen(function* () {
    const reports = yield* OrderReportRepo;
    return {
      outstandingOrdersReport: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          const lines = yield* reports.outstandingOrders(input);
          return user.can("prices.view")
            ? lines
            : lines.map((l) => ({ ...l, price: null, outstandingValue: null }));
        }),
      ordersDueAnalysis: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          const analysis = yield* reports.ordersDue(input);
          return user.can("prices.view")
            ? analysis
            : { ...analysis, rows: analysis.rows.map((r) => ({ ...r, value: null })) };
        }),
      purchaseOrderReport: (input) =>
        reports.purchaseOrders(input).pipe(withCosts(eachOf(blankBookLine))),
    };
  }),
).pipe(Layer.provide(OrderReportRepo.layer), Layer.provide(PurchasingRepo.layer));
