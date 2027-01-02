import { PriceIncreaseImpact, type StaffUser } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { OpenOrderIncreases } from "../sales/OpenOrderIncreases.ts";
import { shownBy } from "../shared/Contacts.ts";
import type { QuoteHandlerFns } from "./handler-types.ts";
import { PriceIncreaseRepo } from "./PriceIncreaseRepo.ts";

/** Its board cost and its grades' prices are the supplier's, so they need `costs.view`. */
const redactImpact = (user: StaffUser, impact: PriceIncreaseImpact) =>
  user.can("costs.view")
    ? impact
    : new PriceIncreaseImpact({ ...impact, boardCostIncrease: null, tierLabels: [], grades: [] });

/** Price increases (docs/quoting.md). Requires `SqlClient`. */
export const IncreasesLive = Layer.merge(PriceIncreaseRepo.layer, OpenOrderIncreases.layer);

export const increasesHandlers = Effect.gen(function* () {
  const increases = yield* PriceIncreaseRepo;
  const openOrders = yield* OpenOrderIncreases;
  return {
    listPriceIncreases: (filter) => increases.list(filter),
    savePriceIncrease: (input) => increases.save(input),
    deletePriceIncrease: ({ id }) => increases.remove(id),
    priceIncreaseImpact: ({ id }) => shownBy(redactImpact)(increases.impact(id)),
    applyPriceIncrease: ({ id }) => increases.apply(id),
    undoPriceIncrease: ({ id }) => increases.undo(id),
    priceIncreaseLetters: ({ id, customerCode }) => increases.letters(id, customerCode),
    listIncreaseOrderLines: ({ increaseId }) => openOrders.list(increaseId),
    raiseOrderLinePrices: (input) => openOrders.raise(input),
    keepOrderLinePrices: (input) => openOrders.keep(input),
  } satisfies Partial<QuoteHandlerFns>;
});
