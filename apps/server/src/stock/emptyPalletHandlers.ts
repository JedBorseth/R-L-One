import { CurrentUser, EmptyPalletRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { PurchasingRepo } from "../purchasing/PurchasingRepo.ts";
import { visibleOrder } from "../purchasing/redact.ts";
import { EmptyPalletRepo } from "./EmptyPalletRepo.ts";

/** Empty pallets' service, with what it raises POs through. */
export const EmptyPalletLive = EmptyPalletRepo.layer.pipe(Layer.provide(PurchasingRepo.layer));

/** Whether the signed-in user sees prices (`costs.view`). */
const showCosts = Effect.gen(function* () {
  return (yield* CurrentUser).can("costs.view");
});

export const EmptyPalletHandlers = EmptyPalletRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* EmptyPalletRepo;
    return {
      listPalletSizes: (input) =>
        Effect.flatMap(showCosts, (costs) => repo.list({ ...input, showCosts: costs })),
      upsertPalletSize: (input) =>
        Effect.flatMap(showCosts, (costs) => repo.upsert({ ...input, showCosts: costs })),
      countEmptyPallets: (input) =>
        Effect.flatMap(showCosts, (costs) => repo.count({ ...input, showCosts: costs })),
      addReusedPallets: (input) =>
        Effect.flatMap(showCosts, (costs) => repo.addReused({ ...input, showCosts: costs })),
      takeOffEmptyPallets: (input) =>
        Effect.flatMap(showCosts, (costs) => repo.takeOff({ ...input, showCosts: costs })),
      emptyPalletHistory: ({ code, limit }) => repo.history(code, limit ?? 50),
      emptyPalletsToOrder: () =>
        Effect.flatMap(showCosts, (costs) => repo.toOrder({ showCosts: costs })),
      // The PO's prices are costs: blanked without `costs.view`.
      raiseEmptyPalletOrder: (input) => repo.raise(input).pipe(visibleOrder),
    };
  }),
).pipe(Layer.provide(EmptyPalletLive));
