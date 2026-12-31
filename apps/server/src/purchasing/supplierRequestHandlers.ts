import {
  CurrentUser,
  Forbidden,
  SupplierRequest,
  SupplierRequestBreak,
  SupplierRequestRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { PriceBooksLive } from "../quoting/price-books-handlers.ts";
import { offsetPage } from "../shared/Paging.ts";
import { eachOf, eachRowOf, withCosts } from "../stock/redact.ts";
import { StockRepo } from "../stock/StockRepo.ts";
import { PurchasingRepo } from "./PurchasingRepo.ts";
import { SupplierPartPrices } from "./SupplierPartPrices.ts";
import { SupplierRequestOrders } from "./SupplierRequestOrders.ts";
import { SupplierRequests } from "./SupplierRequests.ts";

/** A supplier's prices are costs: blanked for staff without `costs.view`. */
const blankRequest = (request: SupplierRequest) =>
  new SupplierRequest({
    ...request,
    breaks: request.breaks.map((b) => new SupplierRequestBreak({ ...b, price: null })),
  });

/** A supplier's prices are costs: nobody uses one they may not see. */
const seesCosts = CurrentUser.use((user) =>
  user.can("costs.view") ? Effect.void : Effect.fail(new Forbidden({ permission: "costs.view" })),
);

const SupplierRequestsLive = SupplierRequestOrders.layer.pipe(
  Layer.provideMerge(SupplierRequests.layer),
  Layer.provide([PurchasingRepo.layer, SupplierPartPrices.layer, StockRepo.layer, PriceBooksLive]),
);

export const SupplierRequestHandlers = SupplierRequestRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* SupplierRequests;
    const orders = yield* SupplierRequestOrders;
    return {
      listSupplierRequests: (input) => repo.list(input).pipe(withCosts(eachOf(blankRequest))),
      pageSupplierRequests: (input) =>
        offsetPage(repo.list, input).pipe(withCosts(eachRowOf(blankRequest))),
      getSupplierRequest: ({ requestNo }) => repo.get(requestNo).pipe(withCosts(blankRequest)),
      createSupplierRequest: (input) => repo.create(input).pipe(withCosts(blankRequest)),
      updateSupplierRequest: (input) => repo.update(input).pipe(withCosts(blankRequest)),
      recordSupplierRequestSent: (input) => repo.recordSent(input).pipe(withCosts(blankRequest)),
      // Entering the prices that came back means seeing them.
      recordSupplierRequestReply: (input) =>
        Effect.andThen(seesCosts, () => repo.recordReply(input)),
      askOtherSuppliers: ({ requestNo, supplierCodes }) =>
        repo.askOthers(requestNo, supplierCodes).pipe(withCosts(eachOf(blankRequest))),
      supplierRequestChoices: ({ requestNo }) =>
        Effect.andThen(seesCosts, () => orders.choices(requestNo)),
      keepSupplierRequestPrices: ({ requestNo, seqs }) =>
        Effect.andThen(seesCosts, () => orders.keep(requestNo, seqs)),
      raiseSupplierRequestOrder: (input) =>
        Effect.gen(function* () {
          yield* seesCosts;
          const user = yield* CurrentUser;
          if (input.keepPrices && !user.can("purchasing.decide") && !user.can("rates.edit")) {
            return yield* new Forbidden({ permission: "purchasing.decide" });
          }
          return yield* orders.raise(input);
        }),
      cancelSupplierRequest: ({ requestNo }) =>
        repo.cancel(requestNo).pipe(withCosts(blankRequest)),
    };
  }),
).pipe(Layer.provide(SupplierRequestsLive));
