import type { IsoDate } from "@rl-one/domain";
import { calendarKey, machinesKey } from "@/rpc/setup";
import { RlOneClient } from "@/rpc-client";

/**
 * Production atoms: works orders (jobs), the machine schedule and production bookings.
 * Every mutation here passes `productionKey`, so the job list, the open job and the
 * schedule all refetch after a booking or a change to a job.
 */
export const productionKey = "production";

/** The server caps a list page at 500 rows. */
export const WORKS_ORDER_PAGE_LIMIT = 500;

/** Every job, newest work first (the browser filters by status). */
export const worksOrdersAtom = RlOneClient.query(
  "listWorksOrders",
  { limit: WORKS_ORDER_PAGE_LIMIT },
  { reactivityKeys: [productionKey] },
);

export const worksOrderQuery = (woNo: number) =>
  RlOneClient.query("getWorksOrder", { woNo }, { reactivityKeys: [productionKey] });

/** Planned operations and machine-day loads between two dates (at most 92 days). */
export const machineScheduleQuery = (from: IsoDate, to: IsoDate) =>
  RlOneClient.query(
    "machineSchedule",
    { from, to },
    { reactivityKeys: [productionKey, calendarKey, machinesKey] },
  );

/** Active machines, for names and board order on the schedule and for a job's route. */
export const machinesAtom = RlOneClient.query(
  "listMachines",
  {},
  { reactivityKeys: [machinesKey] },
);

export const bookProductionAtom = RlOneClient.mutation("bookProduction");
export const bookToStockAtom = RlOneClient.mutation("bookToStock");
export const markJobSheetPrintedAtom = RlOneClient.mutation("markJobSheetPrinted");
export const addJobOperationAtom = RlOneClient.mutation("addJobOperation");
export const updateJobOperationAtom = RlOneClient.mutation("updateJobOperation");
export const deleteJobOperationAtom = RlOneClient.mutation("deleteJobOperation");

/** What the job sheet prints for one job. */
export const jobSheetQuery = (woNo: number) =>
  RlOneClient.query("getJobSheet", { woNo }, { reactivityKeys: [productionKey] });
