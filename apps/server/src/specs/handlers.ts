import { SpecRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RouteOps } from "../estimating/RouteOps.ts";
import { CustomerPriceRepo } from "./CustomerPriceRepo.ts";
import { SpecRepo } from "./SpecRepo.ts";

/** Specs and customer prices. Requires `SqlClient`, `References` and `Sequences`. */
export const SpecsLive = Layer.mergeAll(SpecRepo.layer, CustomerPriceRepo.layer).pipe(
  Layer.provide(RouteOps.layer),
);

export const SpecHandlers = SpecRpcs.toLayer(
  Effect.gen(function* () {
    const specs = yield* SpecRepo;
    const prices = yield* CustomerPriceRepo;
    return {
      listSpecs: (query) => specs.list(query),
      searchSpecsBySize: (query) => specs.searchBySize(query),
      getSpec: (ref) => specs.get(ref),
      createSpec: (input) => specs.create(input),
      updateSpecVersion: (input) => specs.update(input),
      raiseSpecVersion: ({ specNo, versionReason }) => specs.raiseVersion(specNo, versionReason),
      cloneSpec: (input) => specs.clone(input),
      setSpecQtyBreaks: ({ breaks, ...ref }) => specs.setQtyBreaks(ref, breaks),
      setSpecMinOrderValues: ({ minimums, ...ref }) => specs.setMinOrderValues(ref, minimums),
      setSpecRoute: ({ route, ...ref }) => specs.setRoute(ref, route),
      setSpecCharges: ({ charges, ...ref }) => specs.setCharges(ref, charges),
      setSpecStatus: (input) => specs.setStatus(input),
      setSpecPotentialValue: ({ specNo, potentialValue }) =>
        specs.setPotentialValue(specNo, potentialValue),
      moveSpec: (input) => specs.move(input),
      archiveSpec: ({ specNo, archived }) => specs.archive(specNo, archived),
      previewSpecArchive: (cutOff) => specs.previewArchive(cutOff),
      archiveOldSpecs: (input) => specs.archiveOld(input),
      listSpecEvents: ({ specNo }) => specs.listEvents(specNo),
      listSpecSamples: (query) => specs.listSamples(query),
      createSpecSample: (input) => specs.createSample(input),
      replySpecSample: (input) => specs.replySample(input),
      listCustomerPrices: (query) => prices.list(query),
      setCustomerPriceBands: (input) => prices.setBands(input),
      listCustomerPriceHistory: (query) => prices.history(query),
    };
  }),
).pipe(Layer.provide(SpecsLive));
