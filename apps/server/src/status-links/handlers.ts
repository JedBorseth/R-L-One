import { OrderStatusRpcs, StatusLinkRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ProductionCalendar } from "../production/Calendar.ts";
import { StatusLinkRepo } from "./StatusLinkRepo.ts";

const StatusLinkRepoLive = StatusLinkRepo.layer.pipe(Layer.provide(ProductionCalendar.layer));

/** Staff manage order-status links (behind `Authentication`). */
export const StatusLinkHandlers = StatusLinkRpcs.toLayer(
  Effect.gen(function* () {
    const links = yield* StatusLinkRepo;
    return {
      listStatusLinks: (scope) => links.list(scope),
      createStatusLink: (input) => links.create(input),
      revokeStatusLink: ({ id }) => links.revoke(id),
      replaceStatusLink: ({ id }) => links.replace(id),
    };
  }),
).pipe(Layer.provide(StatusLinkRepoLive));

/** The customer's page: no sign-in, the token is the key. */
export const OrderStatusHandlers = OrderStatusRpcs.toLayer(
  Effect.gen(function* () {
    const links = yield* StatusLinkRepo;
    return {
      getOrderStatus: ({ token }) => links.view(token),
      getOrderStatusProof: ({ token, despatchNo }) => links.proof(token, despatchNo),
      countOrderStatusView: ({ token }) => links.countView(token),
    };
  }),
).pipe(Layer.provide(StatusLinkRepoLive));
