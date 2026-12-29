import { CurrentUser, InkRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { PurchasingRepo } from "../purchasing/PurchasingRepo.ts";
import { visibleOrder } from "../purchasing/redact.ts";
import { InkRepo } from "./InkRepo.ts";

/** Ink's service, with what it raises POs through. */
export const InkLive = InkRepo.layer.pipe(Layer.provide(PurchasingRepo.layer));

/** Whether the signed-in user sees prices (`costs.view`). */
const showCosts = Effect.gen(function* () {
  return (yield* CurrentUser).can("costs.view");
});

export const InkHandlers = InkRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* InkRepo;
    return {
      listInks: (input) =>
        Effect.flatMap(showCosts, (costs) => repo.list({ ...input, showCosts: costs })),
      upsertInk: (input) =>
        Effect.flatMap(showCosts, (costs) => repo.upsert({ ...input, showCosts: costs })),
      listPlateInks: ({ toolingId }) => repo.plateInks(toolingId),
      setPlateInks: (input) => repo.setPlateInks(input),
      jobInks: ({ woNo, asOf }) => repo.jobInks(woNo, asOf),
      inkToOrder: () => Effect.flatMap(showCosts, (costs) => repo.toOrder({ showCosts: costs })),
      // The PO's prices are costs: blanked without `costs.view`.
      raiseInkOrder: (input) => repo.raise(input).pipe(visibleOrder),
      countInk: (input) =>
        Effect.flatMap(showCosts, (costs) => repo.count({ ...input, showCosts: costs })),
    };
  }),
).pipe(Layer.provide(InkLive));
