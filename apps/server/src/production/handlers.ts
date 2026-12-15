import { ProductionRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BookingService } from "./BookingService.ts";
import { ProductionCalendar } from "./Calendar.ts";
import { CrewRepo } from "./CrewRepo.ts";
import { JobFactory } from "./JobFactory.ts";
import { JobSheetRepo } from "./JobSheetRepo.ts";
import { PlanSuggestions } from "./PlanSuggestions.ts";
import { WorksOrderRepo } from "./WorksOrderRepo.ts";

/** Production services; require a `SqlClient` and the shared services. */
export const ProductionLive = Layer.mergeAll(
  WorksOrderRepo.layer,
  BookingService.layer,
  JobSheetRepo.layer,
  CrewRepo.layer,
  PlanSuggestions.layer,
).pipe(Layer.provideMerge(JobFactory.layer), Layer.provideMerge(ProductionCalendar.layer));

export const ProductionHandlers = ProductionRpcs.toLayer(
  Effect.gen(function* () {
    const jobs = yield* WorksOrderRepo;
    const bookings = yield* BookingService;
    const sheets = yield* JobSheetRepo;
    const crew = yield* CrewRepo;
    const calendar = yield* ProductionCalendar;
    const suggestions = yield* PlanSuggestions;
    return {
      listWorksOrders: (input) => jobs.list(input),
      getWorksOrder: ({ woNo }) => jobs.get(woNo),
      createStockWorksOrder: (input) => jobs.createStock(input),
      updateWorksOrder: (input) => jobs.update(input),
      getJobSheet: ({ woNo }) => sheets.get(woNo),
      markJobSheetPrinted: ({ woNo }) => jobs.markPrinted(woNo),
      addJobOperation: (input) => jobs.addOperation(input),
      updateJobOperation: (input) => jobs.updateOperation(input),
      deleteJobOperation: ({ operationId }) => jobs.deleteOperation(operationId),
      planOperation: (input) => jobs.plan(input),
      machineSchedule: (input) => jobs.schedule(input),
      moveOperation: (input) => jobs.move(input),
      unplanOperation: ({ operationId }) => jobs.unplan(operationId),
      unplannedOperations: () => jobs.unplanned(),
      planSuggestions: (input) => suggestions.suggest(input),
      acceptPlanSuggestions: (input) => suggestions.accept(input),
      workingWeek: ({ machineCode }) => calendar.workingWeek(machineCode),
      setWorkingWeekDay: (input) => calendar.setWorkingWeekDay(input),
      clearWorkingWeekDay: ({ machineCode, weekday }) =>
        calendar.clearWorkingWeekDay(machineCode, weekday),
      planningSettings: () => calendar.settings(),
      updatePlanningSettings: (input) => calendar.updateSettings(input),
      weekCrew: ({ weekOf }) => crew.week(weekOf),
      setMachineCrew: (input) => crew.setMachine(input),
      copyWeekCrew: (input) => crew.copyWeek(input),
      bookProduction: (input) => bookings.book(input),
      correctBooking: (input) => bookings.correct(input),
      listBookings: (input) => bookings.list(input),
      issueMaterial: (input) => bookings.issue(input),
      reverseMaterialIssue: (input) => bookings.reverseIssue(input),
      bookToStock: (input) => bookings.bookToStock(input),
      completeOperation: (input) => jobs.completeOperation(input),
      completeWorksOrder: (input) => jobs.complete(input),
      cancelWorksOrder: ({ woNo }) => jobs.cancel(woNo),
    };
  }),
).pipe(Layer.provide(ProductionLive));
