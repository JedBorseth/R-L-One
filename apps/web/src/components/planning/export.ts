import type { Machine, MachineSchedule, ScheduledOperation } from "@rl-one/domain";
import { boardGradeText, boardWhereText } from "@/components/production/job-board";
import { shownStep, stepStatus } from "@/components/production/job-step-text";
import { type CsvColumn, cents, csvOf } from "@/lib/csv";
import { orderNumber } from "@/lib/order-ref";
import { resourceOf, runOrder } from "./model";

interface Row {
  readonly op: ScheduledOperation;
  readonly resource: string;
  /** Null on a job of one step. */
  readonly step: ReturnType<typeof shownStep>;
}

const COLUMNS: ReadonlyArray<CsvColumn<Row>> = [
  { header: "Day", value: ({ op }) => op.plannedOn },
  { header: "Resource", value: ({ resource }) => resource },
  { header: "Machine", value: ({ op }) => op.machineCode },
  { header: "Run order", value: ({ op }) => op.sequenceOnDay },
  { header: "Job", value: ({ op }) => op.woNo },
  { header: "Op", value: ({ op }) => op.seq },
  { header: "Customer", value: ({ op }) => op.customerName },
  { header: "Customer PO", value: ({ op }) => op.customerPo },
  {
    header: "Order",
    value: ({ op }) => (op.orderNo === null ? "" : orderNumber({ ...op, orderNo: op.orderNo })),
  },
  { header: "Customer ref", value: ({ op }) => op.customerRef },
  { header: "Item", value: ({ op }) => op.partNo },
  { header: "Description", value: ({ op }) => op.description },
  { header: "Planned qty", value: ({ op }) => op.plannedQty },
  { header: "Booked qty", value: ({ op }) => op.bookedQty },
  { header: "To make", value: ({ op }) => op.remainingQty },
  { header: "Hours", value: ({ op }) => cents(op.estimatedHours) },
  { header: "Due", value: ({ op }) => op.jobDueOn },
  { header: "Late", value: ({ op }) => (op.late ? "Yes" : "") },
  { header: "Board", value: ({ op }) => op.board && boardGradeText(op.board) },
  {
    header: "Board in stock",
    value: ({ op }) => (op.board ? (op.board.inStock ? "Yes" : "Short") : ""),
  },
  { header: "Board where", value: ({ op }) => op.board && boardWhereText(op.board) },
  { header: "Route", value: ({ op }) => op.route },
  // Not "2/3", which a spreadsheet opens as a date.
  { header: "Step", value: ({ step }) => step && `${step.no} of ${step.of}` },
  { header: "Step status", value: ({ step }) => step && stepStatus(step) },
];

/**
 * The planning board as CSV (OrderlineBOX's Export on the Works Order Plan): every operation
 * still to do planned from `from` to `to`, by day, planning resource and run order.
 */
export function boardCsv(
  schedule: MachineSchedule,
  machines: ReadonlyArray<Machine>,
  from: string,
  to: string,
): string {
  const byCode = new Map(machines.map((m) => [m.code, m]));
  const rows = schedule.operations
    .filter((op) => op.completedAt === null && op.plannedOn >= from && op.plannedOn <= to)
    .map((op) => ({
      op,
      resource: resourceOf(op.machineCode, byCode),
      step: shownStep(op.step),
    }))
    .sort(
      (a, b) =>
        a.op.plannedOn.localeCompare(b.op.plannedOn) ||
        a.resource.localeCompare(b.resource) ||
        runOrder(a.op, b.op),
    );
  return csvOf(COLUMNS, rows);
}
