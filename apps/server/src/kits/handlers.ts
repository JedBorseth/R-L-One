import { CurrentUser, KitRpcs, SpecKit } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { SpecsLive } from "../specs/handlers.ts";
import { KitRepo } from "./KitRepo.ts";

/** Kits; require a `SqlClient` and the shared services. */
export const KitsLive = KitRepo.layer.pipe(Layer.provide(SpecsLive));

/** A kit's costing (components and assembly labour) needs `costs.view`; without it, none. */
const visible = <E, R>(effect: Effect.Effect<SpecKit, E, R>) =>
  Effect.gen(function* () {
    const kit = yield* effect;
    const user = yield* CurrentUser;
    return user.can("costs.view") ? kit : new SpecKit({ ...kit, costs: [] });
  });

export const KitHandlers = KitRpcs.toLayer(
  Effect.gen(function* () {
    const kits = yield* KitRepo;
    return {
      getSpecKit: (ref) => visible(kits.specKit(ref)),
      setSpecComponents: ({ components, ...ref }) => visible(kits.setComponents(ref, components)),
      getKitProgress: ({ woNo }) => kits.progress(woNo),
      listOrderKits: ({ orderNo }) => kits.orderKits(orderNo),
      assembleKits: (input) => kits.assemble(input),
    };
  }),
).pipe(Layer.provide(KitsLive));
