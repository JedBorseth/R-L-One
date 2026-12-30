import { CurrentUser, SpecCosting, SpecCostingRpcs, seesQuoteWorkings } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { SpecsLive } from "./handlers.ts";
import { redactSpec } from "./redact.ts";
import { SpecCostingRepo } from "./SpecCostingRepo.ts";

/** Costing specs on the quote engine (docs/quoting.md, "Costing a spec"). */
export const SpecCostingHandlers = SpecCostingRpcs.toLayer(
  Effect.gen(function* () {
    const costing = yield* SpecCostingRepo;
    return {
      // The inputs are a quote's workings: staff who may not see a quote's get none.
      getSpecCosting: (ref) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          const found = yield* costing.get(ref, user.can("prices.edit"));
          return seesQuoteWorkings((p) => user.can(p))
            ? found
            : new SpecCosting({ ...found, inputs: null });
        }),
      costSpec: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          // An approved or ordered version's prices change only for staff with `prices.edit`.
          return redactSpec(user, yield* costing.cost(input, user.can("prices.edit")));
        }),
    };
  }),
).pipe(Layer.provide(SpecsLive));
