import * as Effect from "effect/Effect";
import { actorId } from "../shared/Actor.ts";
import type { QuoteHandlerFns } from "./handler-types.ts";
import { PriceBookRepo } from "./PriceBookRepo.ts";

/**
 * Board price books. OWNER: board agent (docs/quoting.md). Thin: the rules are in
 * `PriceBookRepo`; every change is stamped with the signed-in member of staff.
 */
export const PriceBooksLive = PriceBookRepo.layer;

export const priceBooksHandlers = Effect.gen(function* () {
  const repo = yield* PriceBookRepo;
  const handlers: Pick<
    QuoteHandlerFns,
    "listPriceBooks" | "upsertPriceBook" | "listPriceBookHistory" | "restorePriceBook"
  > = {
    listPriceBooks: ({ includeInactive }) => repo.list(includeInactive ?? false),
    upsertPriceBook: (input) => Effect.flatMap(actorId, (actor) => repo.upsert(input, actor)),
    listPriceBookHistory: ({ code }) => repo.history(code),
    restorePriceBook: ({ code, versionId }) =>
      Effect.flatMap(actorId, (actor) => repo.restore(code, versionId, actor)),
  };
  return handlers;
});
