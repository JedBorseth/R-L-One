import { OrderStatusRpcs, StatusLinkRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { StatusLinkRepo } from "./StatusLinkRepo.ts";

/** Staff manage order-status links (behind `Authentication`). */
export const StatusLinkHandlers = StatusLinkRpcs.toLayer(
  Effect.gen(function* () {
    const links = yield* StatusLinkRepo;
    return {
      listStatusLinks: (scope) => links.list(scope),
      createStatusLink: (input) => links.create(input),
      revokeStatusLink: ({ id }) => links.revoke(id),
    };
  }),
).pipe(Layer.provide(StatusLinkRepo.layer));

/** The customer's page: no sign-in, the token is the key. */
export const OrderStatusHandlers = OrderStatusRpcs.toLayer(
  Effect.gen(function* () {
    const links = yield* StatusLinkRepo;
    return {
      getOrderStatus: ({ token }) => links.view(token),
    };
  }),
).pipe(Layer.provide(StatusLinkRepo.layer));
