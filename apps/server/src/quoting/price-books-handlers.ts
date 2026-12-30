import { CurrentUser, Forbidden } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { EstimatingLive } from "../estimating/handlers.ts";
import { actorId } from "../shared/Actor.ts";
import { BoardList } from "./BoardList.ts";
import type { QuoteHandlerFns } from "./handler-types.ts";
import { PriceBookImpactRepo } from "./PriceBookImpactRepo.ts";
import { PriceBookRepo } from "./PriceBookRepo.ts";

/**
 * Board price books. OWNER: board agent (docs/quoting.md). Thin: the rules are in
 * `PriceBookRepo` and `BoardList`; every change is stamped with the signed-in member of staff.
 */
export const PriceBooksLive = BoardList.layer.pipe(
  Layer.provide(EstimatingLive),
  Layer.provideMerge(PriceBookRepo.layer),
  Layer.merge(PriceBookImpactRepo.live),
);

export const priceBooksHandlers = Effect.gen(function* () {
  const repo = yield* PriceBookRepo;
  const boards = yield* BoardList;
  const impacts = yield* PriceBookImpactRepo;
  const handlers: Pick<
    QuoteHandlerFns,
    | "listPriceBooks"
    | "upsertPriceBook"
    | "addBoard"
    | "listPriceBookHistory"
    | "listScheduledPriceBooks"
    | "cancelScheduledPriceBook"
    | "priceBookImpact"
    | "restorePriceBook"
  > = {
    listPriceBooks: ({ includeInactive }) => repo.list(includeInactive ?? false),
    upsertPriceBook: (input) => Effect.flatMap(actorId, (actor) => repo.upsert(input, actor)),
    addBoard: (input) => Effect.flatMap(actorId, (actor) => boards.add(input, actor)),
    listPriceBookHistory: ({ code }) => repo.history(code),
    listScheduledPriceBooks: ({ code }) => repo.scheduled(code),
    cancelScheduledPriceBook: ({ id }) => repo.cancelScheduled(id),
    // Margins show what things sell at as well as what they cost.
    priceBookImpact: (input) =>
      Effect.gen(function* () {
        const user = yield* CurrentUser;
        if (!user.can("prices.view")) return yield* new Forbidden({ permission: "prices.view" });
        return yield* impacts.impact(input);
      }),
    restorePriceBook: ({ code, versionId }) =>
      Effect.flatMap(actorId, (actor) => repo.restore(code, versionId, actor)),
  };
  return handlers;
});
