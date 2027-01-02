import type { JobOperation, OutworkItem, WorksOrder } from "@rl-one/domain";

/**
 * Operations that are still open can take bookings, unless a supplier does them: that work is
 * received on its purchase order.
 */
export const isBookable = (op: JobOperation) =>
  op.completedAt === null && op.outsideProcessCode === null;

/**
 * A complete job whose order line needs nothing more but whose pallets still hold stock: it
 * goes to waste (its cost charged to the order) or back to free stock. Stock a line is still
 * owed, call-offs months away included, is not left over.
 */
export const needsCloseOut = (job: WorksOrder) =>
  job.status === "complete" && job.orderLineOutstandingQty <= 0 && job.leftoverQty > 0;

/** An outstanding order's job whose line has shipped in full: there is nothing left to make. */
export const shippedInFull = (job: WorksOrder) =>
  (job.status === "open" || job.status === "in_progress") &&
  job.salesOrderLineId !== null &&
  job.orderLineStatus !== "cancelled" &&
  job.orderLineOutstandingQty <= 0;

/** Steps a job still has to plan or run in-house. */
export const stepsToPlan = (job: WorksOrder) =>
  job.operations.filter((o) => o.completedAt === null && o.outsideProcessCode === null);

/** The job can be re-planned: it is open or running and has in-house steps still to do. */
export const canReplan = (job: WorksOrder) =>
  (job.status === "open" || job.status === "in_progress") && stepsToPlan(job).length > 0;

/**
 * A job can be cancelled while nothing was done on it: no bookings, board issued or stock
 * received. The server checks again (and refuses a job with a supplier).
 */
export const canCancel = (job: WorksOrder) =>
  (job.status === "open" || job.status === "in_progress") &&
  job.bookings.length === 0 &&
  job.materialIssues.length === 0 &&
  job.receipts.length === 0;

/**
 * The job's quantity can still move to or from another job: nothing was done on it, and it is
 * not tied to a kit or a sample. The server checks its board and outside work too.
 */
export const canChangeShape = (job: WorksOrder) =>
  canCancel(job) && job.kitWoNo === null && job.sample === null;

/** The route can change while the job is open or running. */
export const isRouteEditable = (job: WorksOrder) =>
  job.status === "open" || job.status === "in_progress";

/**
 * Where a job's steps can be reordered from: after the last one whose work has begun (ticked
 * complete, booked, or sent to or back from its supplier), as the server has it. It also
 * refuses a step with a timer on it, which the job does not say.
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

export const sorted = (ops: ReadonlyArray<JobOperation>) => [...ops].sort((a, b) => a.seq - b.seq);
