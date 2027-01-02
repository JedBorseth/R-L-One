import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { EstimatingLive } from "../estimating/handlers.ts";
import { actorId } from "../shared/Actor.ts";
import { needs } from "../shared/refusals.ts";
import { BoardList } from "./BoardList.ts";
import type { QuoteHandlerFns } from "./handler-types.ts";
import { PriceBookImpactRepo } from "./PriceBookImpactRepo.ts";
import { PriceBookRepo } from "./PriceBookRepo.ts";
import { RatesSchedule } from "./RatesSchedule.ts";

/** Board price books, and rate tables with a start date (docs/quoting.md). */
export const PriceBooksLive = BoardList.layer.pipe(
  Layer.provide(EstimatingLive),
  Layer.provideMerge(PriceBookRepo.layer),
  Layer.merge(PriceBookImpactRepo.live),
  Layer.merge(RatesSchedule.layer),
);

export const priceBooksHandlers = Effect.gen(function* () {
  const repo = yield* PriceBookRepo;
  const boards = yield* BoardList;
  const impacts = yield* PriceBookImpactRepo;
  const rates = yield* RatesSchedule;
  // Margins show what things sell at as well as what they cost.
  const seesPrices = needs("prices.view");
  return {
    listPriceBooks: ({ includeInactive }) => repo.list(includeInactive ?? false),
    upsertPriceBook: (input) => Effect.flatMap(actorId, (actor) => repo.upsert(input, actor)),
    addBoard: (input) => Effect.flatMap(actorId, (actor) => boards.add(input, actor)),
    listPriceBookHistory: ({ code }) => repo.history(code),
    listScheduledPriceBooks: ({ code }) => repo.scheduled(code),
    cancelScheduledPriceBook: ({ id }) => repo.cancelScheduled(id),
    priceBookImpact: (input) => Effect.andThen(seesPrices, impacts.impact(input)),
    listScheduledQuotingRates: () => rates.list(),
    cancelScheduledQuotingRates: ({ id }) => rates.cancel(id),
    quotingRatesImpact: (input) => Effect.andThen(seesPrices, impacts.rates(input)),
    restorePriceBook: ({ code, versionId }) =>
      Effect.flatMap(actorId, (actor) => repo.restore(code, versionId, actor)),
  } satisfies Partial<QuoteHandlerFns>;
});
