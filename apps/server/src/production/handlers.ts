import { CurrentUser, ProductionRpcs, ProductionToStock, type StaffUser } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { RouteOps } from "../estimating/RouteOps.ts";
import { askAboutIssue } from "../shared/AskFirst.ts";
import { forViewer } from "../shared/followFilters.ts";
import { offsetPage } from "../shared/Paging.ts";
import { SpecRepo } from "../specs/SpecRepo.ts";
import { BookingService } from "./BookingService.ts";
import { ProductionCalendar } from "./Calendar.ts";
import { CrewRepo } from "./CrewRepo.ts";
import { DailyTasksRepo } from "./DailyTasksRepo.ts";
import { JobFactory } from "./JobFactory.ts";
import { JobSheetRepo } from "./JobSheetRepo.ts";
import { JobSplits } from "./JobSplits.ts";
import { OrderLineJobs } from "./OrderLineJobs.ts";
import { PlanSuggestions } from "./PlanSuggestions.ts";
import {
  redactArrearsMoved,
  redactIssue,
  redactJobSheet,
  redactReceipt,
  redactSchedule,
  redactScheduled,
  redactUnplanned,
  redactWhatIf,
  redactWorksOrder,
} from "./redact.ts";
import { StockReceipts } from "./StockReceipts.ts";
import { WorksOrderRepo } from "./WorksOrderRepo.ts";

/** Production services; require a `SqlClient` and the shared services. */
export const ProductionLive = Layer.mergeAll(
  WorksOrderRepo.layer,
  BookingService.layer,
  JobSheetRepo.layer,
  CrewRepo.layer,
  DailyTasksRepo.layer,
  PlanSuggestions.layer,
  StockReceipts.layer,
  JobSplits.layer,
  SpecRepo.layer.pipe(Layer.provide(RouteOps.layer)),
  OrderLineJobs.layer.pipe(Layer.provide(JobSheetRepo.layer)),
).pipe(Layer.provideMerge(JobFactory.layer), Layer.provideMerge(ProductionCalendar.layer));

export const ProductionHandlers = ProductionRpcs.toLayer(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const specs = yield* SpecRepo;
    const jobs = yield* WorksOrderRepo;
    const bookings = yield* BookingService;
    const sheets = yield* JobSheetRepo;
    const crew = yield* CrewRepo;
    const dailyTasks = yield* DailyTasksRepo;
    const calendar = yield* ProductionCalendar;
    const suggestions = yield* PlanSuggestions;
    const stockReceipts = yield* StockReceipts;
    const orderJobs = yield* OrderLineJobs;
    const splits = yield* JobSplits;
    /** Blanks the costs the caller may not see (`redact.ts`). */
    const visible =
      <A>(redact: (user: StaffUser, value: A) => A) =>
      <E, R>(effect: Effect.Effect<A, E, R>) =>
        Effect.gen(function* () {
          const value = yield* effect;
          return redact(yield* CurrentUser, value);
        });
    const job = visible(redactWorksOrder);
    const issue = visible(redactIssue);
    const receipt = visible(redactReceipt);
    return {
      listWorksOrders: (input) => forViewer(input, jobs.list),
      pageWorksOrders: (input) => forViewer(input, (mine) => offsetPage(jobs.list, mine)),
      worksOrderCounts: ({ asOf }) => jobs.counts(asOf),
      getWorksOrder: ({ woNo }) => job(jobs.get(woNo)),
      createStockWorksOrder: (input) => job(jobs.createStock(input)),
      updateWorksOrder: (input) => job(jobs.update(input)),
      getJobSheet: ({ woNo }) => sheets.get(woNo).pipe(visible(redactJobSheet)),
      markJobSheetPrinted: ({ woNo }) => job(jobs.markPrinted(woNo)),
      markJobSheetsPrinted: ({ woNos }) => jobs.markManyPrinted(woNos),
      listOrderLineJobs: ({ orderNo, asOf }) => orderJobs.list(orderNo, asOf),
      getOrderJobSheet: ({ orderNo, woNo }) =>
        orderJobs.sheet(orderNo, woNo).pipe(visible(redactJobSheet)),
      addJobOperation: (input) => jobs.addOperation(input),
      // The item first: an item change locks the item, then its jobs.
      setJobSteps: ({ woNos, steps, saveToItem }) =>
        Effect.gen(function* () {
          const item = yield* jobs.itemOf(woNos);
          if (saveToItem) yield* specs.setRoute(item, steps, { anyTime: true });
          yield* jobs.setSteps({ woNos, steps });
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die)),
      updateJobOperation: (input) => jobs.updateOperation(input),
      deleteJobOperation: ({ operationId }) => jobs.deleteOperation(operationId),
      reorderJobOperations: (input) => jobs.reorder(input),
      planOperation: (input) => jobs.plan(input),
      replanWorksOrder: (input) => jobs.replan(input),
      machineSchedule: (input) => jobs.schedule(input).pipe(visible(redactSchedule)),
      machineJobs: (input) => jobs.machineJobs(input),
      moveOperation: (input) => jobs.move(input),
      unplanOperation: ({ operationId, was }) => jobs.unplan(operationId, was),
      unplannedOperations: () => jobs.unplanned().pipe(visible(redactUnplanned)),
      planWhatIf: (input) => jobs.whatIf(input).pipe(visible(redactWhatIf)),
      previewPlanMoves: (input) => jobs.previewMoves(input),
      previewReplan: (input) => jobs.previewReplan(input),
      applyPlanMoves: (input) => jobs.applyMoves(input),
      undoPlanMoves: (input) => jobs.undoMoves(input),
      planHours: (input) => jobs.planHours(input),
      planArrears: (input) => jobs.arrears(input).pipe(visible(redactScheduled)),
      rescheduleArrears: (input) => jobs.rescheduleArrears(input).pipe(visible(redactArrearsMoved)),
      planSuggestions: (input) => suggestions.suggest(input),
      acceptPlanSuggestions: (input) => suggestions.accept(input),
      workingWeek: ({ machineCode }) => calendar.workingWeek(machineCode),
      setWorkingWeekDay: (input) => calendar.setWorkingWeekDay(input),
      clearWorkingWeekDay: ({ machineCode, weekday }) =>
        calendar.clearWorkingWeekDay(machineCode, weekday),
      planningSettings: () => calendar.settings(),
      updatePlanningSettings: (input) => calendar.updateSettings(input),
      weekCrew: ({ weekOf }) => crew.week(weekOf),
      usualMachines: ({ asOf }) => crew.usualMachines(asOf),
      dailyTasks: ({ day }) => dailyTasks.get(day),
      saveDailyTasks: (input) => dailyTasks.save(input),
      clearDailyTasks: ({ day }) => dailyTasks.clear(day),
      upcomingJobs: (input) => dailyTasks.upcoming(input),
      setMachineCrew: (input) => crew.setMachine(input),
      copyWeekCrew: (input) => crew.copyWeek(input),
      bookProduction: (input) => bookings.book(input),
      bookProductionBatch: (input) => bookings.bookBatch(input),
      correctBooking: (input) => bookings.correct(input),
      listBookings: (input) => bookings.list(input),
      pageBookings: (input) => offsetPage(bookings.list, input),
      issueMaterial: (input) =>
        Effect.gen(function* () {
          const rows = yield* askAboutIssue(sql)(
            input.woNo,
            bookings.issue(input),
            Effect.orDie(jobs.get(input.woNo)),
          );
          const user = yield* CurrentUser;
          return rows.map((row) => redactIssue(user, row));
        }),
      reverseMaterialIssue: (input) => issue(bookings.reverseIssue(input)),
      bookToStock: (input) => receipt(bookings.bookToStock(input)),
      bookProductionToStock: (input) =>
        Effect.gen(function* () {
          const done = yield* bookings.bookAndStock(input);
          const user = yield* CurrentUser;
          return new ProductionToStock({
            booking: done.booking,
            receipt: redactReceipt(user, done.receipt),
          });
        }),
      reverseJobReceipt: (input) => receipt(stockReceipts.reverse(input)),
      amendJobReceipt: (input) => receipt(stockReceipts.amend(input)),
      completeOperation: (input) => jobs.completeOperation(input),
      completeWorksOrder: (input) => job(jobs.complete(input)),
      reopenWorksOrder: ({ woNo }) => job(jobs.reopen(woNo)),
      splitWorksOrder: (input) =>
        job(splits.split(input).pipe(Effect.flatMap((woNo) => Effect.orDie(jobs.get(woNo))))),
      mergeWorksOrders: (input) =>
        job(splits.merge(input).pipe(Effect.flatMap((woNo) => Effect.orDie(jobs.get(woNo))))),
      mergeableJobs: ({ woNo }) => splits.mergeable(woNo),
      holdWorksOrder: (input) => job(jobs.hold(input)),
      releaseWorksOrder: ({ woNo }) => job(jobs.release(woNo)),
      setJobCadReady: (input) => job(jobs.setCadReady(input)),
      cancelWorksOrder: ({ woNo, boardPo }) => job(jobs.cancel(woNo, boardPo)),
    };
  }),
).pipe(Layer.provide(ProductionLive));
