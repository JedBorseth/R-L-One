import { ToolingRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ToolingRepo } from "./ToolingRepo.ts";

/** The die and printing plate register. Requires `SqlClient`. */
export const ToolingHandlers = ToolingRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* ToolingRepo;
    return {
      listTooling: (query) => repo.list(query),
      getTooling: ({ id }) => repo.get(id),
      createTooling: (input) => repo.create(input),
      updateTooling: (input) => repo.update(input),
      retireTooling: (input) => repo.retire(input),
    };
  }),
).pipe(Layer.provide(ToolingRepo.layer));
