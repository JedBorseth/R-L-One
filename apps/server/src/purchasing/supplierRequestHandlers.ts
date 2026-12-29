import {
  CurrentUser,
  Forbidden,
  SupplierRequest,
  SupplierRequestBreak,
  SupplierRequestRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { offsetPage } from "../shared/Paging.ts";
import { eachOf, eachRowOf, withCosts } from "../stock/redact.ts";
import { SupplierRequests } from "./SupplierRequests.ts";

/** A supplier's prices are costs: blanked for staff without `costs.view`. */
const blankRequest = (request: SupplierRequest) =>
  new SupplierRequest({
    ...request,
    breaks: request.breaks.map((b) => new SupplierRequestBreak({ ...b, price: null })),
  });

export const SupplierRequestHandlers = SupplierRequestRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* SupplierRequests;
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
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          if (!user.can("costs.view")) return yield* new Forbidden({ permission: "costs.view" });
          return yield* repo.recordReply(input);
        }),
      cancelSupplierRequest: ({ requestNo }) =>
        repo.cancel(requestNo).pipe(withCosts(blankRequest)),
    };
  }),
).pipe(Layer.provide(SupplierRequests.layer));
