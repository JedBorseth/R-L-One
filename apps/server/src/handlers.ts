import { RlOneRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { AuthenticationLive } from "./Authentication.ts";
import { CustomerRepo, CustomerRepoLive } from "./CustomerRepo.ts";

export const CustomerHandlers = RlOneRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* CustomerRepo;
    return {
      listCustomers: () => repo.list,
      getCustomer: ({ code }) => repo.get(code),
      createCustomer: (input) => repo.create(input),
    };
  }),
).pipe(Layer.provide(CustomerRepoLive));

/**
 * Every RPC handler the backend serves, plus the middleware the contract
 * declares. Requires a `SqlClient`.
 */
export const RpcHandlers = Layer.mergeAll(CustomerHandlers, AuthenticationLive);
