import {
  CurrentUser,
  KitProgress,
  KitRpcs,
  SpecComponent,
  type SpecComponentInput,
  SpecKit,
  type StaffUser,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { SpecsLive } from "../specs/handlers.ts";
import { KitRepo } from "./KitRepo.ts";

/** Kits; require a `SqlClient` and the shared services. */
export const KitsLive = KitRepo.layer.pipe(Layer.provide(SpecsLive));

/**
 * A kit's costing (components and assembly labour) and its bought-in parts' costs need
 * `costs.view`; without it, none.
 */
const visible = <E, R>(effect: Effect.Effect<SpecKit, E, R>) =>
  Effect.gen(function* () {
    const kit = yield* effect;
    const user = yield* CurrentUser;
    return user.can("costs.view")
      ? kit
      : new SpecKit({
          ...kit,
          costs: [],
          unratedMachines: [],
          components: kit.components.map(
            (c) => new SpecComponent({ ...c, unitCost: null, setupCost: null }),
          ),
        });
  });

/** A kit's assembly labour needs `costs.view`; its counts don't. */
const progressFor = (user: StaffUser, kit: KitProgress): KitProgress =>
  user.can("costs.view") ? kit : new KitProgress({ ...kit, labourEach: null, unratedMachines: [] });

/**
 * Components as sent by someone who may not see costs: each bought-in part keeps the cost it
 * has, since they were not shown it.
 */
const keepCosts = (components: ReadonlyArray<SpecComponentInput>, current: SpecKit) =>
  components.map((component): SpecComponentInput => {
    if (!("componentPartId" in component)) return component;
    const { unitCost: _, setupCost: __, ...rest } = component;
    const was = current.components.find((c) => c.partId === component.componentPartId);
    return {
      ...rest,
      ...(was?.unitCost == null ? {} : { unitCost: was.unitCost }),
      ...(was?.setupCost == null ? {} : { setupCost: was.setupCost }),
    };
  });

export const KitHandlers = KitRpcs.toLayer(
  Effect.gen(function* () {
    const kits = yield* KitRepo;
    return {
      getSpecKit: (ref) => visible(kits.specKit(ref)),
      setSpecComponents: ({ components, ...ref }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          const entered = user.can("costs.view")
            ? components
            : keepCosts(components, yield* kits.specKit(ref));
          return yield* visible(kits.setComponents(ref, entered));
        }),
      getKitProgress: ({ woNo }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          const kit = yield* kits.progress(woNo);
          return kit && progressFor(user, kit);
        }),
      listOrderKits: ({ orderNo }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          return (yield* kits.orderKits(orderNo)).map((kit) => progressFor(user, kit));
        }),
      assembleKits: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          return progressFor(user, yield* kits.assemble(input));
        }),
    };
  }),
).pipe(Layer.provide(KitsLive));
