import type {
  IsoDate,
  ListWorksOrdersInput,
  PlanMove,
  ReplanWorksOrderInput,
  WorksOrderSummary,
} from "@rl-one/domain";
import { calendarKey, machinesKey, planningSettingsKey } from "@/rpc/setup";
import { stockKey } from "@/rpc/stock";
import { editedCodesQuery, type Payload, queriesOf, RlOneClient } from "@/rpc-client";

/** Every mutation here passes `productionKey`, so the job list, open job and schedule refetch. */
export const productionKey = "production";

export const jobListPaging = {
  pageSize: 50,
  reactivityKeys: [productionKey],
  rowKey: (job: WorksOrderSummary) => job.woNo,
};

const query = queriesOf(productionKey);

export const worksOrdersQuery = (payload: ListWorksOrdersInput) =>
  query("listWorksOrders", payload);

/** The Production list's figures over every job, `today` as the browser sees it. */
export const worksOrderCountsQuery = (today: string) =>
  query("worksOrderCounts", { asOf: today as IsoDate });

/** Finished parts whose part number or description contains `search`, for a stock job. */
export const finishedPartsQuery = (search: string) =>
  queriesOf(stockKey)("listParts", {
    kind: "finished",
    ...(search.trim() ? { search: search.trim() } : {}),
    limit: 30,
  });

export const createStockWorksOrderAtom = RlOneClient.mutation("createStockWorksOrder");
export const reverseJobReceiptAtom = RlOneClient.mutation("reverseJobReceipt");

export const worksOrderQuery = (woNo: number) => query("getWorksOrder", { woNo });

const scheduleQuery = queriesOf(productionKey, calendarKey, machinesKey);

/**
 * Planned operations and machine-day loads (at most 92 days); `doneFrom` adds the steps finished
 * that were planned from then on.
 */
export const machineScheduleQuery = (from: IsoDate, to: IsoDate, doneFrom?: IsoDate) =>
  scheduleQuery("machineSchedule", { from, to, ...(doneFrom === undefined ? {} : { doneFrom }) });

/** One machine's days between two dates: its hours, what is planned, and its operations. */
export const machineDaysQuery = (machineCode: string, from: IsoDate, to: IsoDate) =>
  scheduleQuery("machineSchedule", { machineCode, from, to });

/** Active machines, for names and board order on the schedule and for a job's route. */
export const machinesAtom = queriesOf(machinesKey)("listMachines", {});

export const unplannedOperationsAtom = query("unplannedOperations");

/** Planning-board moves: machine, day and run order; or back to the drawer. */
export const moveOperationAtom = RlOneClient.mutation("moveOperation");
export const unplanOperationAtom = RlOneClient.mutation("unplanOperation");
export const planOperationAtom = RlOneClient.mutation("planOperation");

/** Mutations of the weekly crew pass this key, so every week's roster refetches. */
export const crewKey = "crew";

export const weekCrewQuery = (weekOf: IsoDate) => queriesOf(crewKey)("weekCrew", { weekOf });

export const setMachineCrewAtom = RlOneClient.mutation("setMachineCrew");

/** Each active operator's usual machine as of a day, for the daily tasks sheet. */
export const usualMachinesQuery = (asOf: IsoDate) =>
  queriesOf(crewKey, productionKey)("usualMachines", { asOf });

/** Mutations of the daily tasks sheet pass this key. */
export const dailyTasksKey = "daily-tasks";

/** A day's daily tasks sheet, if one was kept, and the latest kept before it. */
export const dailyTasksQuery = (day: IsoDate) => queriesOf(dailyTasksKey)("dailyTasks", { day });

/** Outstanding jobs due by `through`, overdue ones too: the daily tasks sheet's due soon. */
export const upcomingJobsQuery = (through: IsoDate) => query("upcomingJobs", { through });

export const saveDailyTasksAtom = RlOneClient.mutation("saveDailyTasks");
export const clearDailyTasksAtom = RlOneClient.mutation("clearDailyTasks");
export const copyWeekCrewAtom = RlOneClient.mutation("copyWeekCrew");

export const operatorsAtom = editedCodesQuery("operator");

export const downtimeReasonsAtom = editedCodesQuery("downtime_reason");

export const wasteReasonsAtom = editedCodesQuery("waste_reason");

/** Open pallets allocated to a job (board bought for it, and its finished stock). */
export const jobPalletsQuery = (woNo: number) =>
  query("listPallets", { worksOrderNo: woNo, limit: 100 });

export const operationBookingsQuery = (operationId: number) =>
  query("listBookings", { operationId, limit: 100 });

export const issueMaterialAtom = RlOneClient.mutation("issueMaterial");
export const completeWorksOrderAtom = RlOneClient.mutation("completeWorksOrder");
/** Putting a job's mistakes right on its page. */
export const reopenWorksOrderAtom = RlOneClient.mutation("reopenWorksOrder");
export const updateWorksOrderAtom = RlOneClient.mutation("updateWorksOrder");
export const correctBookingAtom = RlOneClient.mutation("correctBooking");
export const reverseMaterialIssueAtom = RlOneClient.mutation("reverseMaterialIssue");
export const completeOperationAtom = RlOneClient.mutation("completeOperation");
export const bookProductionAtom = RlOneClient.mutation("bookProduction");
export const bookProductionBatchAtom = RlOneClient.mutation("bookProductionBatch");
/** One machine's outstanding jobs planned on or before `through`, late ones included. */
export const machineJobsQuery = (machineCode: string, through: IsoDate) =>
  query("machineJobs", { machineCode, through });
/** Read on demand by the batch screen as rows are added (not kept as live queries). */
export const fetchMachineJobsAtom = RlOneClient.lookup("machineJobs");
export const fetchWorksOrderAtom = RlOneClient.lookup("getWorksOrder");
export const amendJobReceiptAtom = RlOneClient.mutation("amendJobReceipt");
/** The planning board's what-if: the plan after unsaved moves. */
export const planWhatIfQuery = (payload: Payload<"planWhatIf">) => query("planWhatIf", payload);
export const planMovesPreviewQuery = (moves: readonly [PlanMove, ...ReadonlyArray<PlanMove>]) =>
  query("previewPlanMoves", { moves });
/** The same, asked once as a card is dropped. */
export const lookupPlanMovesAtom = RlOneClient.lookup("previewPlanMoves");
/** The steps whose day a re-plan would change: from a start day, or back from the due date. */
export const replanPreviewQuery = (payload: ReplanWorksOrderInput) =>
  query("previewReplan", payload);
export const applyPlanMovesAtom = RlOneClient.mutation("applyPlanMoves");
/** Puts a bulk move back: each step on the day, place and machine it had. */
export const undoPlanMovesAtom = RlOneClient.mutation("undoPlanMoves");
export const planHoursQuery = (from: IsoDate, to: IsoDate) =>
  scheduleQuery("planHours", { from, to });
/** Operations still to do planned before `before` (PCKt020c). */
export const planArrearsQuery = (before: IsoDate) => query("planArrears", { before });
export const rescheduleArrearsAtom = RlOneClient.mutation("rescheduleArrears");
export const bookToStockAtom = RlOneClient.mutation("bookToStock");
/** A last-step booking and its goods to stock, in one transaction. */
export const bookProductionToStockAtom = RlOneClient.mutation("bookProductionToStock");
export const markJobSheetPrintedAtom = RlOneClient.mutation("markJobSheetPrinted");
/** Several sheets in one go: a print of many is recorded whole or not at all. */
export const markJobSheetsPrintedAtom = RlOneClient.mutation("markJobSheetsPrinted");
export const setJobStepsAtom = RlOneClient.mutation("setJobSteps");
export const addJobOperationAtom = RlOneClient.mutation("addJobOperation");
export const updateJobOperationAtom = RlOneClient.mutation("updateJobOperation");
export const deleteJobOperationAtom = RlOneClient.mutation("deleteJobOperation");
export const reorderJobOperationsAtom = RlOneClient.mutation("reorderJobOperations");
/** Re-planning a job's dates and cancelling it, from its page. */
export const replanWorksOrderAtom = RlOneClient.mutation("replanWorksOrder");
export const cancelWorksOrderAtom = RlOneClient.mutation("cancelWorksOrder");
/** Splitting a job nobody has started, and merging such jobs back into one. */
export const splitWorksOrderAtom = RlOneClient.mutation("splitWorksOrder");
export const mergeWorksOrdersAtom = RlOneClient.mutation("mergeWorksOrders");
export const mergeableJobsQuery = (woNo: number) => query("mergeableJobs", { woNo });
/** A job on hold can't be started on the tablets until it is released. */
export const holdWorksOrderAtom = RlOneClient.mutation("holdWorksOrder");
export const releaseWorksOrderAtom = RlOneClient.mutation("releaseWorksOrder");
export const setJobCadReadyAtom = RlOneClient.mutation("setJobCadReady");

/** Jobs that are late, or will be as planned (the At risk panel). */
export const jobsAtRiskQuery = (today: string) =>
  query("jobsAtRisk", { asOf: today as IsoDate }, { staleTime: "15 seconds" });

export const jobSheetQuery = (woNo: number) => query("getJobSheet", { woNo });

/** An order's jobs, with their board and sheet. Anyone who can see the order may read it. */
export const orderLineJobsQuery = (orderNo: number, today: string) =>
  query("listOrderLineJobs", { orderNo, asOf: today as IsoDate });

/** A job's sheet seen from its order (`orders.view`); reading it records nothing. */
export const orderJobSheetQuery = (orderNo: number, woNo: number) =>
  query("getOrderJobSheet", { orderNo, woNo });

/** Suggested plan days for unplanned operations: every job, or one job. */
export const planSuggestionsQuery = (woNo?: number) =>
  queriesOf(
    productionKey,
    calendarKey,
    machinesKey,
    planningSettingsKey,
  )("planSuggestions", woNo === undefined ? {} : { woNo });
export const acceptPlanSuggestionsAtom = RlOneClient.mutation("acceptPlanSuggestions");

export const jobCustomerSheetsAtom = (woNo: number) => query("jobCustomerSheets", { woNo });
export const receiveCustomerSheetsAtom = RlOneClient.mutation("receiveCustomerSheets");
export const removeCustomerSheetsAtom = RlOneClient.mutation("removeCustomerSheets");
