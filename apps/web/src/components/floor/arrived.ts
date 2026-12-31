import type { FloorJob, JobSheet } from "@rl-one/domain";

/** What came from the step before this one, when it is finished and made fewer than planned. */
export interface ShortArrival {
  /** The machine it came from; "outwork" from a supplier. */
  readonly from: string;
  /** All that came. */
  readonly qty: number;
  /** Of it, what is not booked here yet, good or scrap. */
  readonly left: number;
}

/**
 * The step before is finished and made fewer than this step is planned for, so no more is
 * coming: 235 of 240. Null while it still runs, when it made enough, or when its count can't be
 * compared (it counts sheets and this step counts boxes, or it was finished without a count).
 */
export const shortArrival = (
  job: Pick<FloorJob, "seq" | "plannedQty" | "bookedQty" | "scrappedQty">,
  sheet: Pick<JobSheet, "operations"> | null,
): ShortArrival | null => {
  const piece = sheet?.operations.find((o) => o.seq === job.seq)?.piece;
  const before = sheet?.operations
    .filter((o) => o.seq < job.seq && o.piece === piece)
    .reduce<JobSheet["operations"][number] | null>(
      (last, o) => (last === null || o.seq > last.seq ? o : last),
      null,
    );
  if (!before || before.completedAt === null) return null;
  if (before.plannedQty !== job.plannedQty) return null;
  if (before.bookedQty <= 0 || before.bookedQty >= job.plannedQty) return null;
  return {
    from: before.outsideProcess !== null ? "outwork" : before.machineCode,
    qty: before.bookedQty,
    left: Math.max(0, before.bookedQty - job.bookedQty - job.scrappedQty),
  };
};
