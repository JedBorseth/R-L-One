import { type CustomerReturn, CustomerReturnRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { InvoiceService } from "../invoicing/InvoiceService.ts";
import { InvoiceStore } from "../invoicing/InvoiceStore.ts";
import { JobFactory } from "../production/JobFactory.ts";
import { OrderPricing } from "../sales/OrderPricing.ts";
import { offsetPage } from "../shared/Paging.ts";
import { eachOf, eachRowOf, withCosts } from "../stock/redact.ts";
import { CustomerReturns } from "./CustomerReturns.ts";

/** What the goods cost is for staff with `costs.view`. */
const blankReturn = (r: CustomerReturn): CustomerReturn => ({
  ...r,
  scrappedValue: null,
  lines: r.lines.map((l) => ({ ...l, unitCost: null, value: null })),
});

export const CustomerReturnHandlers = CustomerReturnRpcs.toLayer(
  Effect.gen(function* () {
    const returns = yield* CustomerReturns;
    return {
      recordCustomerReturn: (input) => returns.record(input).pipe(withCosts(blankReturn)),
      makeReturnReplacements: ({ returnNo, dueOn }) =>
        returns.replace(returnNo, dueOn).pipe(withCosts(blankReturn)),
      listCustomerReturns: (input) => returns.list(input).pipe(withCosts(eachOf(blankReturn))),
      pageCustomerReturns: (input) =>
        offsetPage(returns.list, input).pipe(withCosts(eachRowOf(blankReturn))),
      getCustomerReturn: ({ returnNo }) => returns.get(returnNo).pipe(withCosts(blankReturn)),
      creditCustomerReturn: (input) => returns.credit(input).pipe(withCosts(blankReturn)),
      linkCustomerReturnCredit: ({ returnNo, creditNoteNo }) =>
        returns.linkCredit(returnNo, creditNoteNo).pipe(withCosts(blankReturn)),
      setCustomerReturnNoCredit: ({ returnNo, reason }) =>
        returns.setNoCredit(returnNo, reason).pipe(withCosts(blankReturn)),
      cancelCustomerReturn: ({ returnNo, reason }) =>
        returns.cancel(returnNo, reason).pipe(withCosts(blankReturn)),
    };
  }),
).pipe(
  Layer.provide(
    CustomerReturns.layer.pipe(
      Layer.provide(InvoiceService.layer),
      Layer.provide(InvoiceStore.layer),
      Layer.provide(OrderPricing.layer),
      Layer.provide(JobFactory.layer),
    ),
  ),
);
