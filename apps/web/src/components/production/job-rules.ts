import type { JobOperation, OutworkItem, WorksOrder } from "@rl-one/domain";

export const isRouteEditable = (job: WorksOrder) =>
  job.status === "open" || job.status === "in_progress";

/** A supplier's work is not booked but received on its purchase order. */
export const isBookable = (op: JobOperation) =>
  op.completedAt === null && op.outsideProcessCode === null;

/**
 * A complete job whose order line needs nothing more but whose pallets still hold stock. Stock a
 * line is still owed, call-offs months away included, is not left over.
 */
export const needsCloseOut = (job: WorksOrder) =>
  job.status === "complete" && job.orderLineOutstandingQty <= 0 && job.leftoverQty > 0;

/** An outstanding order's job whose line has shipped in full: there is nothing left to make. */
export const shippedInFull = (job: WorksOrder) =>
  isRouteEditable(job) &&
  job.salesOrderLineId !== null &&
  job.orderLineStatus !== "cancelled" &&
  job.orderLineOutstandingQty <= 0;

export const stepsToPlan = (job: WorksOrder) => job.operations.filter(isBookable);

export const canReplan = (job: WorksOrder) => isRouteEditable(job) && stepsToPlan(job).length > 0;

/** Nothing was done on it yet. The server checks again (and refuses a job with a supplier). */
export const canCancel = (job: WorksOrder) =>
  isRouteEditable(job) &&
  job.bookings.length === 0 &&
  job.materialIssues.length === 0 &&
  job.receipts.length === 0;

/**
 * Nothing was done on it, and it is not tied to a kit or a sample. The server checks its board and
 * outside work too.
 */
export const canChangeShape = (job: WorksOrder) =>
  canCancel(job) && job.kitWoNo === null && job.sample === null;

/**
 * Where a job's steps can be reordered from: after the last one whose work has begun, as the
 * server has it. It also refuses a step with a timer on it, which the job does not say.
 */
export const firstMovable = (
  ops: ReadonlyArray<JobOperation>,
  outwork: ReadonlyArray<OutworkItem>,
): number =>
  ops.findLastIndex(
    (op) =>
      !isOperationEditable(op) ||
      op.bookedQty > 0 ||
      op.scrappedQty > 0 ||
      outwork.some((item) => item.operationId === op.id && item.sentQty > 0),
  ) + 1;

/** A step with nothing booked and not ticked complete can change machine or be removed. */
export const isOperationEditable = (op: JobOperation) =>
  op.completedAt === null && op.bookingCount === 0;

/** `ids` with the one at `at` taken out and put back so it ends up at `to`. */
export const movedTo = (ids: ReadonlyArray<number>, at: number, to: number) => {
  const rest = ids.toSpliced(at, 1);
  return rest.toSpliced(to, 0, ids[at]!);
};

export const sorted = <Op extends { readonly seq: number }>(ops: ReadonlyArray<Op>) =>
  [...ops].sort((a, b) => a.seq - b.seq);
