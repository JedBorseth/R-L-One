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

/** The step whose work comes to step `seq`, of the same piece (outer box or sleeve). */
export const stepBefore = <S extends { readonly seq: number; readonly piece?: string }>(
  route: ReadonlyArray<S>,
  seq: number,
): S | undefined => {
  const piece = route.find((o) => o.seq === seq)?.piece;
  return route.filter((o) => o.seq < seq && o.piece === piece).sort((a, b) => b.seq - a.seq)[0];
};

/**
 * The step before finished with fewer than this step is planned for: 235 of 240. Null when the
 * counts can't be compared (sheets against boxes, or no count).
 */
export const shortArrival = (
  job: Pick<FloorJob, "seq" | "plannedQty" | "bookedQty" | "scrappedQty">,
  sheet: Pick<JobSheet, "operations"> | null,
): ShortArrival | null => {
  const before = stepBefore(sheet?.operations ?? [], job.seq);
  if (!before || before.completedAt === null) return null;
  if (before.plannedQty !== job.plannedQty) return null;
  if (before.bookedQty <= 0 || before.bookedQty >= job.plannedQty) return null;
  return {
    from: before.outsideProcess !== null ? "outwork" : before.machineCode,
    qty: before.bookedQty,
    left: Math.max(0, before.bookedQty - job.bookedQty - job.scrappedQty),
  };
};
