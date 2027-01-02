import {
  CurrentUser,
  KitProgress,
  KitRpcs,
  SpecComponent,
  type SpecComponentInput,
  SpecKit,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { SpecsLive } from "../specs/handlers.ts";
import { eachOf, withCosts } from "../stock/redact.ts";
import { KitRepo } from "./KitRepo.ts";

export const KitsLive = KitRepo.layer.pipe(Layer.provide(SpecsLive));

const hideCosts = (kit: SpecKit) =>
  new SpecKit({
    ...kit,
    costs: [],
    unratedMachines: [],
    components: kit.components.map(
      (c) => new SpecComponent({ ...c, unitCost: null, setupCost: null }),
    ),
  });

/** A kit's assembly labour is a cost; its counts aren't. */
const hideLabour = (kit: KitProgress) =>
  new KitProgress({ ...kit, labourEach: null, unratedMachines: [] });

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
      getSpecKit: (ref) => kits.specKit(ref).pipe(withCosts(hideCosts)),
      setSpecComponents: ({ components, ...ref }) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          const entered = user.can("costs.view")
            ? components
            : keepCosts(components, yield* kits.specKit(ref));
          return yield* kits.setComponents(ref, entered);
        }).pipe(withCosts(hideCosts)),
      getKitProgress: ({ woNo }) =>
        kits.progress(woNo).pipe(withCosts((kit) => kit && hideLabour(kit))),
      listOrderKits: ({ orderNo }) => kits.orderKits(orderNo).pipe(withCosts(eachOf(hideLabour))),
      assembleKits: (input) => kits.assemble(input).pipe(withCosts(hideLabour)),
    };
  }),
).pipe(Layer.provide(KitsLive));
