import {
  CurrentUser,
  EstimatingRpcs,
  type StaffUser,
  type Style,
  type StyleDetail,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { EstimatingRepo } from "./EstimatingRepo.ts";
import { RouteOps } from "./RouteOps.ts";
import { redactMachine, redactStyle, redactSupplierMaterial } from "./redact.ts";

/** Estimating master data. Requires `SqlClient` and `References`. */
export const EstimatingLive = EstimatingRepo.layer.pipe(Layer.provideMerge(RouteOps.layer));

/** Runs `effect` and passes its result through `redact` for the signed-in user. */
const seen =
  <A>(redact: (user: StaffUser, a: A) => A) =>
  <E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const a = yield* effect;
      return redact(yield* CurrentUser, a);
    });

/** `seen` for a list. */
const seenAll =
  <A>(redact: (user: StaffUser, a: A) => A) =>
  <E, R>(effect: Effect.Effect<ReadonlyArray<A>, E, R>) =>
    Effect.gen(function* () {
      const rows = yield* effect;
      const user = yield* CurrentUser;
      return rows.map((row) => redact(user, row));
    });

export const EstimatingHandlers = EstimatingRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* EstimatingRepo;
    const style = seen<StyleDetail>(redactStyle);
    const machine = seen(redactMachine);
    const supplierMaterial = seen(redactSupplierMaterial);
    return {
      listFlutes: ({ includeInactive }) => repo.listFlutes(includeInactive ?? false),
      upsertFlute: (input) => repo.upsertFlute(input),
      listStyles: (query) => seenAll<Style>(redactStyle)(repo.listStyles(query)),
      getStyle: ({ id }) => style(repo.getStyle(id)),
      createStyle: (input) => style(repo.createStyle(input)),
      updateStyle: (input) => style(repo.updateStyle(input)),
      setStyleRoute: ({ id, route, seen }) => style(repo.setStyleRoute(id, route, seen)),
      cloneStyle: (input) => style(repo.cloneStyle(input)),
      listMaterials: (query) => repo.listMaterials(query),
      createMaterial: (input) => repo.createMaterial(input),
      updateMaterial: (input) => repo.updateMaterial(input),
      addStandardMaterials: (input) => repo.addStandardMaterials(input),
      listSupplierMaterials: (query) =>
        seenAll(redactSupplierMaterial)(repo.listSupplierMaterials(query)),
      upsertSupplierMaterial: (input) => supplierMaterial(repo.upsertSupplierMaterial(input)),
      deleteSupplierMaterial: ({ id }) => repo.deleteSupplierMaterial(id),
      listMachines: (query) => seenAll(redactMachine)(repo.listMachines(query)),
      getMachine: ({ code }) => machine(repo.getMachine(code)),
      createMachine: (input) => machine(repo.createMachine(input)),
      updateMachine: (input) => machine(repo.updateMachine(input)),
      listCalendarDays: (query) => repo.listCalendarDays(query),
      setCalendarDay: (input) => repo.setCalendarDay(input),
      deleteCalendarDay: ({ id }) => repo.deleteCalendarDay(id),
      setCalendarDays: (input) => repo.setCalendarDays(input),
      clearCalendarDays: (input) => repo.clearCalendarDays(input),
      copyMachineCalendar: (input) => repo.copyMachineCalendar(input),
      applyMachineStandards: ({ code }) => repo.applyMachineStandards(code),
    };
  }),
).pipe(Layer.provide(EstimatingLive));
