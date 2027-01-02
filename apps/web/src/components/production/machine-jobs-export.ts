import type { JobStep, MachineJob } from "@rl-one/domain";
import { type CsvColumn, csvOf } from "@/lib/csv";
import { orderNumber } from "@/lib/order-ref";
import { sampleText } from "./job-sample";
import { shownStep, stepCount, stepStatus } from "./job-step-text";

/**
 * A machine's outstanding jobs (OrderlineBOX PCKt036, Jobs By Machine) in words, for the
 * Bookings screen, its printed list and its CSV, so all three say the same.
 */

/** Whether an operation could be booked as OrderlineBOX has it, and why not. */
export const bookableText = (j: MachineJob) =>
  j.bookable ? "Bookable" : !j.jobSheetPrinted ? "Sheet not printed" : "Not loaded";

/** A step planned on a day before `today` and still not done. */
export const isOverdue = (j: MachineJob, today: string) => j.plannedOn < today;

/** What `say` has of a step; nothing for a job of one. */
const ofMany = (j: MachineJob, say: (step: JobStep) => string) => {
  const step = shownStep(j.step);
  return step === null ? "" : say(step);
};

const columns = (today: string): ReadonlyArray<CsvColumn<MachineJob>> => [
  { header: "Planned", value: (j) => j.plannedOn },
  { header: "Overdue", value: (j) => (isOverdue(j, today) ? "Yes" : "") },
  { header: "Run order", value: (j) => j.sequenceOnDay },
  { header: "Due", value: (j) => j.jobDueOn },
  { header: "Job", value: (j) => j.woNo },
  { header: "Op", value: (j) => j.seq },
  { header: "Machine", value: (j) => j.machineCode },
  {
    header: "Step",
    value: (j) => ofMany(j, (step) => stepCount(step).replace("/", " of ")),
  },
  { header: "Step status", value: (j) => ofMany(j, stepStatus) },
  { header: "Customer", value: (j) => j.customerName ?? "Stock job" },
  { header: "Customer PO", value: (j) => j.customerPo },
  {
    header: "Order",
    value: (j) => (j.orderNo === null ? "" : orderNumber({ orderNo: j.orderNo, lineNo: j.lineNo })),
  },
  { header: "Customer ref", value: (j) => j.customerRef },
  { header: "Item", value: (j) => j.partNo },
  { header: "Description", value: (j) => j.description },
  { header: "Order qty", value: (j) => j.orderQty },
  { header: "Planned qty", value: (j) => j.plannedQty },
  { header: "Loaded", value: (j) => j.loadedQty },
  { header: "Booked", value: (j) => j.bookedQty },
  { header: "To make", value: (j) => j.remainingQty },
  { header: "Hours", value: (j) => Math.round(j.estimatedHours * 100) / 100 },
  { header: "Bookable", value: bookableText },
  { header: "Sample", value: (j) => sampleText(j.sample) ?? "" },
];

/** The list as CSV, in the order the server gives it (plan day, then run order). */
export const machineJobsCsv = (rows: ReadonlyArray<MachineJob>, today: string): string =>
  csvOf(columns(today), rows);
