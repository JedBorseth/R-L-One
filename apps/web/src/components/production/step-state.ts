import type { JobOperation } from "@rl-one/domain";

export type OpState = "done" | "running" | "started" | "planned" | "unplanned" | "outside";

/** Something is booked on the step: one booked and then corrected back to nothing has not started. */
const started = (op: JobOperation) =>
  [op.bookedQty, op.scrappedQty, op.setupHours, op.runHours, op.downHours].some((v) => v > 0);

/** Where a step of a job is; `timed` when a clock on a tablet is on it now, paused ones too. */
export const opState = (op: JobOperation, timed: boolean): OpState => {
  if (op.completedAt !== null) return "done";
  if (op.outsideProcessCode !== null) return "outside";
  if (timed) return "running";
  if (started(op)) return "started";
  return op.plannedOn !== null ? "planned" : "unplanned";
};
