import { PriceChangeRpcs, SpecDeletionRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { QuoteEngines } from "../quoting/QuoteEngines.ts";
import { QuotingSetupRepo } from "../quoting/QuotingSetupRepo.ts";
import { SpecsLive } from "../specs/handlers.ts";
import { SpecDeletionRepo } from "./SpecDeletionRepo.ts";
import { SpecRecostRepo } from "./SpecRecostRepo.ts";
import { SupplierPriceChangeRepo } from "./SupplierPriceChangeRepo.ts";

/**
 * Spec recosts and supplier price changes (docs/departures.md, "Bulk price changes
 * and recosts"). Every RPC here needs `costs.view` or an edit permission, so nothing is
 * redacted.
 */
export const PriceChangeHandlers = PriceChangeRpcs.toLayer(
  Effect.gen(function* () {
    const recosts = yield* SpecRecostRepo;
    const changes = yield* SupplierPriceChangeRepo;
    return {
      previewSpecRecost: (scope) => recosts.preview(scope),
      applySpecRecost: (input) => recosts.apply(input),
      listSpecRecosts: () => recosts.list(),
      getSpecRecost: ({ id }) => recosts.get(id),
      previewSupplierPriceChange: (input) => changes.preview(input),
      applySupplierPriceChange: (input) => changes.apply(input),
      cancelSupplierPriceChange: ({ id }) => changes.cancel(id),
      listSupplierPriceChanges: (query) => changes.list(query),
      listSupplierPriceHistory: (query) => changes.history(query),
    };
  }),
).pipe(
  Layer.provide(
    Layer.mergeAll(
      SpecRecostRepo.layer.pipe(
        Layer.provide(QuotingSetupRepo.layer),
        Layer.provide(QuoteEngines.layer),
        Layer.provide(SpecsLive),
      ),
      SupplierPriceChangeRepo.layer,
    ),
  ),
);

/** Deleting specs for good (OrderlineBOX PCKs004). */
export const SpecDeletionHandlers = SpecDeletionRpcs.toLayer(
  Effect.gen(function* () {
    const deletions = yield* SpecDeletionRepo;
    return {
      previewSpecDeletion: ({ specNos }) => deletions.check(specNos),
      deleteSpecs: (input) => deletions.remove(input),
      listSpecDeletions: () => deletions.list(),
    };
  }),
).pipe(Layer.provide(SpecDeletionRepo.layer));
