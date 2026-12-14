import * as Effect from "effect/Effect";
import type { QuoteHandlerFns } from "./handler-types.ts";
import { PriceIncreaseRepo } from "./PriceIncreaseRepo.ts";

/**
 * Price increases (docs/quoting.md). OWNER: increases agent. Requires `SqlClient`.
 */
export const IncreasesLive = PriceIncreaseRepo.layer;

export const increasesHandlers = Effect.gen(function* () {
  const increases = yield* PriceIncreaseRepo;
  const handlers: Pick<
    QuoteHandlerFns,
    | "listPriceIncreases"
    | "savePriceIncrease"
    | "deletePriceIncrease"
    | "priceIncreaseImpact"
    | "applyPriceIncrease"
    | "undoPriceIncrease"
    | "priceIncreaseLetters"
  > = {
    listPriceIncreases: (filter) => increases.list(filter),
    savePriceIncrease: (input) => increases.save(input),
    deletePriceIncrease: ({ id }) => increases.remove(id),
    priceIncreaseImpact: ({ id }) => increases.impact(id),
    applyPriceIncrease: ({ id }) => increases.apply(id),
    undoPriceIncrease: ({ id }) => increases.undo(id),
    priceIncreaseLetters: ({ id, customerCode }) => increases.letters(id, customerCode),
  };
  return handlers;
});
