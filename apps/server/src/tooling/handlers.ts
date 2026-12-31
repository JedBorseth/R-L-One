import { Tooling, ToolingNeed, ToolingPurchase, ToolingRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { eachOf, withCosts } from "../stock/redact.ts";
import { DieTypeRepo } from "./DieTypeRepo.ts";
import { ToolingRepo } from "./ToolingRepo.ts";
import { ToolingSettingsRepo } from "./ToolingSettingsRepo.ts";

/** What a tool cost and what customers paid for it are for staff with `costs.view`. */
const blankTooling = (tool: Tooling) =>
  new Tooling({
    ...tool,
    cost: null,
    charge: null,
    purchases: tool.purchases.map((p) => new ToolingPurchase({ ...p, cost: null, charge: null })),
  });

const blankNeed = (need: ToolingNeed) => new ToolingNeed({ ...need, charge: null });

/**
 * The die and printing plate register, die types (Setup > Die types) and Tooling to order.
 * Requires `SqlClient`.
 */
export const ToolingHandlers = ToolingRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* ToolingRepo;
    const dieTypes = yield* DieTypeRepo;
    const settings = yield* ToolingSettingsRepo;
    return {
      listTooling: (query) => repo.list(query).pipe(withCosts(eachOf(blankTooling))),
      getTooling: ({ id }) => repo.get(id).pipe(withCosts(blankTooling)),
      createTooling: (input) => repo.create(input).pipe(withCosts(blankTooling)),
      updateTooling: (input) => repo.update(input).pipe(withCosts(blankTooling)),
      retireTooling: (input) => repo.retire(input).pipe(withCosts(blankTooling)),
      linkToolingSpec: (input) => repo.linkSpec(input).pipe(withCosts(blankTooling)),
      getToolingSettings: () => settings.get,
      setToolingSettings: (input) => settings.set(input),
      listDieTypes: () => dieTypes.list,
      saveDieType: (input) => dieTypes.save(input),
      setDieTypeRetired: (input) => dieTypes.setRetired(input),
      reorderDieTypes: ({ codes }) => dieTypes.reorder(codes),
      listToolingNeeds: (query) => repo.listNeeds(query).pipe(withCosts(eachOf(blankNeed))),
      dismissToolingNeed: (input) => repo.dismissNeed(input).pipe(withCosts(blankNeed)),
      restoreToolingNeed: ({ id }) => repo.restoreNeed(id).pipe(withCosts(blankNeed)),
      flagToolingRepair: (input) => repo.flagRepair(input).pipe(withCosts(blankTooling)),
      markToolingRepaired: (input) => repo.markRepaired(input).pipe(withCosts(blankTooling)),
      listToolingGaps: ({ kind }) => repo.listGaps(kind),
      listToolingRepairs: (query) => repo.listRepairs(query),
    };
  }),
).pipe(Layer.provide([ToolingRepo.layer, DieTypeRepo.layer, ToolingSettingsRepo.layer]));
