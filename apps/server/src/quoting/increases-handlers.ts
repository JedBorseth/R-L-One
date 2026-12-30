import { CurrentUser, PriceIncreaseImpact } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { OpenOrderIncreases } from "../sales/OpenOrderIncreases.ts";
import type { QuoteHandlerFns } from "./handler-types.ts";
import { PriceIncreaseRepo } from "./PriceIncreaseRepo.ts";

/**
 * Price increases (docs/quoting.md). OWNER: increases agent. Requires `SqlClient`. The
 * impact's board cost and a supplier increase's grade prices (supplier prices) are blanked for callers without `costs.view`; the rest already needs
 * `prices.view` to call.
 */
export const IncreasesLive = Layer.merge(PriceIncreaseRepo.layer, OpenOrderIncreases.layer);

export const increasesHandlers = Effect.gen(function* () {
  const increases = yield* PriceIncreaseRepo;
  const openOrders = yield* OpenOrderIncreases;
  const handlers: Pick<
    QuoteHandlerFns,
    | "listPriceIncreases"
    | "savePriceIncrease"
    | "deletePriceIncrease"
    | "priceIncreaseImpact"
    | "applyPriceIncrease"
    | "undoPriceIncrease"
    | "priceIncreaseLetters"
    | "listIncreaseOrderLines"
    | "raiseOrderLinePrices"
    | "keepOrderLinePrices"
  > = {
    listPriceIncreases: (filter) => increases.list(filter),
    savePriceIncrease: (input) => increases.save(input),
    deletePriceIncrease: ({ id }) => increases.remove(id),
    priceIncreaseImpact: ({ id }) =>
      Effect.gen(function* () {
        const impact = yield* increases.impact(id);
        const user = yield* CurrentUser;
        return user.can("costs.view")
          ? impact
          : new PriceIncreaseImpact({
              ...impact,
              boardCostIncrease: null,
              tierLabels: [],
              grades: [],
            });
      }),
    applyPriceIncrease: ({ id }) => increases.apply(id),
    undoPriceIncrease: ({ id }) => increases.undo(id),
    priceIncreaseLetters: ({ id, customerCode }) => increases.letters(id, customerCode),
    listIncreaseOrderLines: ({ increaseId }) => openOrders.list(increaseId),
    raiseOrderLinePrices: (input) => openOrders.raise(input),
    keepOrderLinePrices: (input) => openOrders.keep(input),
  };
  return handlers;
});
