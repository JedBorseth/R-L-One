import { EstimatingRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { EstimatingRepo } from "./EstimatingRepo.ts";
import { RouteOps } from "./RouteOps.ts";

/** Estimating master data. Requires `SqlClient` and `References`. */
export const EstimatingLive = EstimatingRepo.layer.pipe(Layer.provideMerge(RouteOps.layer));

export const EstimatingHandlers = EstimatingRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* EstimatingRepo;
    return {
      listFlutes: ({ includeInactive }) => repo.listFlutes(includeInactive ?? false),
      upsertFlute: (input) => repo.upsertFlute(input),
      listStyles: (query) => repo.listStyles(query),
      getStyle: ({ id }) => repo.getStyle(id),
      createStyle: (input) => repo.createStyle(input),
      updateStyle: (input) => repo.updateStyle(input),
      setStyleRoute: ({ id, route }) => repo.setStyleRoute(id, route),
      listMaterials: (query) => repo.listMaterials(query),
      createMaterial: (input) => repo.createMaterial(input),
      updateMaterial: (input) => repo.updateMaterial(input),
      listSupplierMaterials: (query) => repo.listSupplierMaterials(query),
      upsertSupplierMaterial: (input) => repo.upsertSupplierMaterial(input),
      listMachines: (query) => repo.listMachines(query),
      getMachine: ({ code }) => repo.getMachine(code),
      createMachine: (input) => repo.createMachine(input),
      updateMachine: (input) => repo.updateMachine(input),
      listCalendarDays: (query) => repo.listCalendarDays(query),
      setCalendarDay: (input) => repo.setCalendarDay(input),
      deleteCalendarDay: ({ id }) => repo.deleteCalendarDay(id),
    };
  }),
).pipe(Layer.provide(EstimatingLive));
