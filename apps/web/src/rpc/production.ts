import type {
  IsoDate,
  ListWorksOrdersInput,
  PlanMove,
  ReplanWorksOrderInput,
  WorksOrderSummary,
} from "@rl-one/domain";
import { calendarKey, machinesKey, planningSettingsKey } from "@/rpc/setup";
import { stockKey } from "@/rpc/stock";
import { keys, RlOneClient } from "@/rpc-client";

/**
 * Production atoms: works orders (jobs), the machine schedule and production bookings.
 * Every mutation here passes `productionKey`, so the job list, the open job and the
 * schedule all refetch after a booking or a change to a job.
 */
export const productionKey = "production";

/** How the Production list pages (`useInfiniteList("pageWorksOrders", …)`). */
export const jobListPaging = {
  pageSize: 50,
  reactivityKeys: [productionKey],
  rowKey: (job: WorksOrderSummary) => job.woNo,
};

/** Jobs matching a filter, up to its `limit`. */
export const worksOrdersQuery = (payload: ListWorksOrdersInput) =>
  RlOneClient.query("listWorksOrders", payload, { reactivityKeys: [productionKey] });

/** The Production list's figures over every job, `today` as the browser sees it. */
export const worksOrderCountsQuery = (today: string) =>
  RlOneClient.query(
    "worksOrderCounts",
    { asOf: today as IsoDate },
    { reactivityKeys: [productionKey] },
  );

/** Finished parts whose part number or description contains `search`, for a stock job. */
export const finishedPartsQuery = (search: string) =>
  RlOneClient.query(
    "listParts",
    { kind: "finished", ...(search.trim() ? { search: search.trim() } : {}), limit: 30 },
    { reactivityKeys: [stockKey] },
  );

export const createStockWorksOrderAtom = RlOneClient.mutation("createStockWorksOrder");
export const reverseJobReceiptAtom = RlOneClient.mutation("reverseJobReceipt");

export const worksOrderQuery = (woNo: number) =>
  RlOneClient.query("getWorksOrder", { woNo }, { reactivityKeys: [productionKey] });

/**
 * Planned operations and machine-day loads between two dates (at most 92 days); with `doneFrom`,
 * the steps finished that were planned from that day on too.
 */
export const machineScheduleQuery = (from: IsoDate, to: IsoDate, doneFrom?: IsoDate) =>
  RlOneClient.query(
    "machineSchedule",
    { from, to, ...(doneFrom === undefined ? {} : { doneFrom }) },
    { reactivityKeys: [productionKey, calendarKey, machinesKey] },
  );

/** One machine's days between two dates: its hours, what is planned, and its operations. */
export const machineDaysQuery = (machineCode: string, from: IsoDate, to: IsoDate) =>
  RlOneClient.query(
    "machineSchedule",
    { machineCode, from, to },
    { reactivityKeys: [productionKey, calendarKey, machinesKey] },
  );

/** Active machines, for names and board order on the schedule and for a job's route. */
export const machinesAtom = RlOneClient.query(
  "listMachines",
  {},
  { reactivityKeys: [machinesKey] },
);

/** Operations nobody has planned yet: the planning board's drawer. */
export const unplannedOperationsAtom = RlOneClient.query("unplannedOperations", undefined, {
  reactivityKeys: [productionKey],
});

/** Planning-board moves: machine, day and run order; or back to the drawer. */
export const moveOperationAtom = RlOneClient.mutation("moveOperation");
export const unplanOperationAtom = RlOneClient.mutation("unplanOperation");
export const planOperationAtom = RlOneClient.mutation("planOperation");

/** Mutations of the weekly crew pass this key, so every week's roster refetches. */
export const crewKey = "crew";

/** Who runs which machine in the week that starts on Monday `weekOf`. */
export const weekCrewQuery = (weekOf: IsoDate) =>
  RlOneClient.query("weekCrew", { weekOf }, { reactivityKeys: [crewKey] });

export const setMachineCrewAtom = RlOneClient.mutation("setMachineCrew");

/** Each active operator's usual machine as of a day, for the daily tasks sheet. */
export const usualMachinesQuery = (asOf: IsoDate) =>
  RlOneClient.query("usualMachines", { asOf }, { reactivityKeys: [crewKey, productionKey] });

/** Mutations of the daily tasks sheet pass this key. */
export const dailyTasksKey = "daily-tasks";

/** A day's daily tasks sheet, if one was kept, and the latest kept before it. */
export const dailyTasksQuery = (day: IsoDate) =>
  RlOneClient.query("dailyTasks", { day }, { reactivityKeys: [dailyTasksKey] });

/** Outstanding jobs due by `through`, overdue ones too: the daily tasks sheet's due soon. */
export const upcomingJobsQuery = (through: IsoDate) =>
  RlOneClient.query("upcomingJobs", { through }, { reactivityKeys: [productionKey] });

export const saveDailyTasksAtom = RlOneClient.mutation("saveDailyTasks");
export const clearDailyTasksAtom = RlOneClient.mutation("clearDailyTasks");
export const copyWeekCrewAtom = RlOneClient.mutation("copyWeekCrew");

/** Active operators, for the crew pickers. */
export const operatorsAtom = RlOneClient.query(
  "listReferenceCodes",
  { kind: "operator" },
  { reactivityKeys: [keys.referenceCodes] },
);

/** Why a machine stood: optional on a booking. */
export const downtimeReasonsAtom = RlOneClient.query(
  "listReferenceCodes",
  { kind: "downtime_reason" },
  { reactivityKeys: [keys.referenceCodes] },
);

/** Why sheets were scrapped: optional on a booking. */
export const wasteReasonsAtom = RlOneClient.query(
  "listReferenceCodes",
  { kind: "waste_reason" },
  { reactivityKeys: [keys.referenceCodes] },
);

/** Open pallets of a part, for picking board to issue. */
export const partPalletsQuery = (partId: number) =>
  RlOneClient.query("listPallets", { partId, limit: 100 }, { reactivityKeys: [productionKey] });

/** Open pallets allocated to a job (board bought for it, and its finished stock). */
export const jobPalletsQuery = (woNo: number) =>
  RlOneClient.query(
    "listPallets",
    { worksOrderNo: woNo, limit: 100 },
    { reactivityKeys: [productionKey] },
  );

/** What has been booked on one operation of a job. */
export const operationBookingsQuery = (operationId: number) =>
  RlOneClient.query(
    "listBookings",
    { operationId, limit: 100 },
    { reactivityKeys: [productionKey] },
  );

export const issueMaterialAtom = RlOneClient.mutation("issueMaterial");
export const completeWorksOrderAtom = RlOneClient.mutation("completeWorksOrder");
/** Putting a job's mistakes right on its page. */
export const reopenWorksOrderAtom = RlOneClient.mutation("reopenWorksOrder");
export const updateWorksOrderAtom = RlOneClient.mutation("updateWorksOrder");
export const correctBookingAtom = RlOneClient.mutation("correctBooking");
export const reverseMaterialIssueAtom = RlOneClient.mutation("reverseMaterialIssue");
export const completeOperationAtom = RlOneClient.mutation("completeOperation");
export const bookProductionAtom = RlOneClient.mutation("bookProduction");
/** Batch bookings (PCKt033): many lines at once, each booked on its own. */
export const bookProductionBatchAtom = RlOneClient.mutation("bookProductionBatch");
/** One machine's outstanding jobs planned on or before `through`, late ones included. */
export const machineJobsQuery = (machineCode: string, through: IsoDate) =>
  RlOneClient.query("machineJobs", { machineCode, through }, { reactivityKeys: [productionKey] });
/** Read on demand by the batch screen as rows are added (not kept as live queries). */
export const fetchMachineJobsAtom = RlOneClient.lookup("machineJobs");
export const fetchWorksOrderAtom = RlOneClient.lookup("getWorksOrder");
export const amendJobReceiptAtom = RlOneClient.mutation("amendJobReceipt");
/** The planning board's what-if: the plan after unsaved moves. */
export const planWhatIfQuery = (payload: {
  readonly from: IsoDate;
  readonly to: IsoDate;
  readonly doneFrom?: IsoDate;
  readonly moves: ReadonlyArray<PlanMove>;
}) => RlOneClient.query("planWhatIf", payload, { reactivityKeys: [productionKey] });
/** The steps whose day some moves would change, later steps that follow included. */
export const planMovesPreviewQuery = (moves: readonly [PlanMove, ...ReadonlyArray<PlanMove>]) =>
  RlOneClient.query("previewPlanMoves", { moves }, { reactivityKeys: [productionKey] });
/** The same, asked once as a card is dropped. */
export const lookupPlanMovesAtom = RlOneClient.lookup("previewPlanMoves");
/** The steps whose day a re-plan would change: from a start day, or back from the due date. */
export const replanPreviewQuery = (payload: ReplanWorksOrderInput) =>
  RlOneClient.query("previewReplan", payload, { reactivityKeys: [productionKey] });
export const applyPlanMovesAtom = RlOneClient.mutation("applyPlanMoves");
/** Puts a bulk move back: each step on the day, place and machine it had. */
export const undoPlanMovesAtom = RlOneClient.mutation("undoPlanMoves");
/** Hours planned against hours booked, by planning line and day. */
export const planHoursQuery = (from: IsoDate, to: IsoDate) =>
  RlOneClient.query(
    "planHours",
    { from, to },
    { reactivityKeys: [productionKey, calendarKey, machinesKey] },
  );
/** Operations still to do planned before `before` (PCKt020c). */
export const planArrearsQuery = (before: IsoDate) =>
  RlOneClient.query("planArrears", { before }, { reactivityKeys: [productionKey] });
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
export const mergeableJobsQuery = (woNo: number) =>
  RlOneClient.query("mergeableJobs", { woNo }, { reactivityKeys: [productionKey] });
/** A job on hold can't be started on the tablets until it is released. */
export const holdWorksOrderAtom = RlOneClient.mutation("holdWorksOrder");
export const releaseWorksOrderAtom = RlOneClient.mutation("releaseWorksOrder");
/** Marks a job's CAD ready, or not; it stops nothing. */
export const setJobCadReadyAtom = RlOneClient.mutation("setJobCadReady");

/** Jobs that are late, or will be as planned (the At risk panel). */
export const jobsAtRiskQuery = (today: string) =>
  RlOneClient.query(
    "jobsAtRisk",
    { asOf: today as IsoDate },
    { reactivityKeys: [productionKey], staleTime: "15 seconds" },
  );

/** What the job sheet prints for one job. */
export const jobSheetQuery = (woNo: number) =>
  RlOneClient.query("getJobSheet", { woNo }, { reactivityKeys: [productionKey] });

/**
 * The jobs made for an order's lines, with where each has got, its board and its sheet: the
 * order page's Lines panel. Anyone who can see the order may read it.
 */
export const orderLineJobsQuery = (orderNo: number, today: string) =>
  RlOneClient.query(
    "listOrderLineJobs",
    { orderNo, asOf: today as IsoDate },
    { reactivityKeys: [productionKey] },
  );

/** A job's sheet seen from its order (`orders.view`); reading it records nothing. */
export const orderJobSheetQuery = (orderNo: number, woNo: number) =>
  RlOneClient.query("getOrderJobSheet", { orderNo, woNo }, { reactivityKeys: [productionKey] });

/** Suggested plan days for unplanned operations: every job, or one job. */
export const planSuggestionsQuery = (woNo?: number) =>
  RlOneClient.query("planSuggestions", woNo === undefined ? {} : { woNo }, {
    reactivityKeys: [productionKey, calendarKey, machinesKey, planningSettingsKey],
  });
export const acceptPlanSuggestionsAtom = RlOneClient.mutation("acceptPlanSuggestions");

/** A labour-only job's receipts of the customer's own sheets. */
export const jobCustomerSheetsAtom = (woNo: number) =>
  RlOneClient.query("jobCustomerSheets", { woNo }, { reactivityKeys: [productionKey] });
export const receiveCustomerSheetsAtom = RlOneClient.mutation("receiveCustomerSheets");
export const removeCustomerSheetsAtom = RlOneClient.mutation("removeCustomerSheets");
