/** Below this share of the quoted cost, an actual cost is more likely missing something than good. */
const LOW_SHARE = 0.5;

/**
 * Why a job's actual cost looks short, so its margin reads too high: no board or other material was
 * booked to it, time was booked on a machine with no labour rate, or it comes to under half of
 * what was quoted. Null when it looks complete, or when nothing at all is recorded (the cost shows
 * as unknown then).
 */
export const jobCostGap = (job: {
  /** Undefined when it isn't known here. */
  readonly material: number | undefined;
  readonly quotedCost: number | null;
  readonly actualCost: number | null;
  /** Machines with time booked to it and no labour rate. */
  readonly noRateMachines?: ReadonlyArray<string>;
}): string | null => {
  if (job.actualCost === null) return null;
  if (job.material === 0) return "No material booked";
  if (job.noRateMachines !== undefined && job.noRateMachines.length > 0) {
    return `No labour rate on ${job.noRateMachines.join(", ")}`;
  }
  if (job.quotedCost !== null && job.actualCost < job.quotedCost * LOW_SHARE) {
    return "Under half the quoted cost";
  }
  return null;
};
