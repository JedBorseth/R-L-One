import { OrderlineRpcs } from "@orderline/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { CustomerRepo, CustomerRepoLive } from "./CustomerRepo.ts";

export const CustomerHandlers = OrderlineRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* CustomerRepo;
    return {
      listCustomers: () => repo.list,
      getCustomer: ({ code }) => repo.get(code),
      createCustomer: (input) => repo.create(input),
    };
  }),
).pipe(Layer.provide(CustomerRepoLive));

/** Every RPC handler the backend serves. Requires a `SqlClient`. */
export const RpcHandlers = CustomerHandlers;
