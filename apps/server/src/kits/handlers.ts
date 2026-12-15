import { KitRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { SpecsLive } from "../specs/handlers.ts";
import { KitRepo } from "./KitRepo.ts";

/** Kits; require a `SqlClient` and the shared services. */
export const KitsLive = KitRepo.layer.pipe(Layer.provide(SpecsLive));

export const KitHandlers = KitRpcs.toLayer(
  Effect.gen(function* () {
    const kits = yield* KitRepo;
    return {
      getSpecKit: (ref) => kits.specKit(ref),
      setSpecComponents: ({ components, ...ref }) => kits.setComponents(ref, components),
      getKitProgress: ({ woNo }) => kits.progress(woNo),
      listOrderKits: ({ orderNo }) => kits.orderKits(orderNo),
      assembleKits: (input) => kits.assemble(input),
    };
  }),
).pipe(Layer.provide(KitsLive));
