import { CurrentUser, InkRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { PurchasingRepo } from "../purchasing/PurchasingRepo.ts";
import { visibleOrder } from "../purchasing/redact.ts";
import { InkRepo } from "./InkRepo.ts";
import { blankInk, blankInkOrder, eachOf, withCosts } from "./redact.ts";

/** Ink's service, with what it raises POs through. */
export const InkLive = InkRepo.layer.pipe(Layer.provide(PurchasingRepo.layer));

export const InkHandlers = InkRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* InkRepo;
    return {
      listInks: (input) => repo.list(input).pipe(withCosts(eachOf(blankInk))),
      upsertInk: (input) =>
        Effect.flatMap(CurrentUser, (user) => repo.upsert(input, user.can("costs.view"))).pipe(
          withCosts(blankInk),
        ),
      listPlateInks: ({ toolingId }) => repo.plateInks(toolingId),
      setPlateInks: (input) => repo.setPlateInks(input),
      jobInks: ({ woNo, asOf }) => repo.jobInks(woNo, asOf),
      inkToOrder: () => repo.toOrder().pipe(withCosts(eachOf(blankInkOrder))),
      // The PO's prices are costs: blanked without `costs.view`.
      raiseInkOrder: (input) => repo.raise(input).pipe(visibleOrder),
      countInk: (input) => repo.count(input).pipe(withCosts(blankInk)),
    };
  }),
).pipe(Layer.provide(InkLive));
