import type { Machine, MachineSchedule } from "@rl-one/domain";
import { boardGradeText, boardWhereText } from "@/components/production/job-board";
import { shownStep, stepStatus } from "@/components/production/job-step-text";
import { toCsv } from "@/lib/csv";
import { orderNumber } from "@/lib/order-ref";
import { resourceOf } from "./model";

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
    .map((op) => ({ op, resource: resourceOf(op.machineCode, byCode) }))
    .sort(
      (a, b) =>
        a.op.plannedOn.localeCompare(b.op.plannedOn) ||
        a.resource.localeCompare(b.resource) ||
        (a.op.sequenceOnDay ?? Number.MAX_SAFE_INTEGER) -
          (b.op.sequenceOnDay ?? Number.MAX_SAFE_INTEGER) ||
        a.op.woNo - b.op.woNo ||
        a.op.seq - b.op.seq,
    );
  return toCsv(
    [
      "Day",
      "Resource",
      "Machine",
      "Run order",
      "Job",
      "Op",
      "Customer",
      "Customer PO",
      "Order",
      "Customer ref",
      "Item",
      "Description",
      "Planned qty",
      "Booked qty",
      "To make",
      "Hours",
      "Due",
      "Late",
      "Board",
      "Board in stock",
      "Board where",
      "Route",
      "Step",
      "Step status",
    ],
    rows.map(({ op, resource }) => [
      op.plannedOn,
      resource,
      op.machineCode,
      op.sequenceOnDay,
      op.woNo,
      op.seq,
      op.customerName ?? "",
      op.customerPo,
      op.orderNo === null ? "" : orderNumber({ orderNo: op.orderNo, lineNo: op.lineNo }),
      op.customerRef ?? "",
      op.partNo,
      op.description,
      op.plannedQty,
      op.bookedQty,
      op.remainingQty,
      Math.round(op.estimatedHours * 100) / 100,
      op.jobDueOn,
      op.late ? "Yes" : "",
      op.board ? boardGradeText(op.board) : "",
      op.board ? (op.board.inStock ? "Yes" : "Short") : "",
      op.board ? boardWhereText(op.board) : "",
      op.route ?? "",
      ...stepCells(op),
    ]),
  );
}

/** "2 of 3" and "After step 1, JLP"; blank on a job of one step. */
const stepCells = (op: MachineSchedule["operations"][number]): readonly [string, string] => {
  const step = shownStep(op.step);
  // Not "2/3", which a spreadsheet opens as a date.
  return step === null ? ["", ""] : [`${step.no} of ${step.of}`, stepStatus(step)];
};
