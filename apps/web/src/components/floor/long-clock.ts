import type { FloorJob, ProductionTimer } from "@rl-one/domain";
import { businessDate } from "@rl-one/domain";

/** Longer than a shift: somebody went home without pressing Stop. */
export const FORGOTTEN_SECONDS = 12 * 3600;
/** Never asked about under this: a hard job runs over, and a question every time is not read. */
const NORMAL_SECONDS = 2 * 3600;
/** A full day's running, for a run with no speed to plan by; also a whole night shift. */
const SHIFT_SECONDS = 8 * 3600;
/** This many times what was planned is no longer a slow setup or run. */
const FAR_OVER = 3;

export interface LongClock {
  /** What was planned, in minutes; null when nothing says. */
  readonly plannedMinutes: number | null;
}

/** Minutes a setup or run should take; null when the route has no time for it. */
const plannedMinutes = (
  kind: ProductionTimer["kind"],
  job: Pick<FloorJob, "setupMinutes" | "runSpeed" | "remainingQty"> | null,
): number | null => {
  if (job === null) return null;
  if (kind === "setup") return job.setupMinutes > 0 ? job.setupMinutes : null;
  if (kind === "run" && job.runSpeed > 0 && job.remainingQty > 0) {
    return (job.remainingQty / job.runSpeed) * 60;
  }
  return null;
};

/**
 * A clock that looks forgotten when it is stopped, so its time is asked about before it is
 * booked: far past what was planned, past a shift, or left on overnight. A night shift works
 * across midnight, so a new date alone says nothing. Null for a clock that looks right.
 */
export const longClock = (clock: {
  readonly timer: Pick<ProductionTimer, "kind" | "startedAt">;
  readonly job: Pick<FloorJob, "setupMinutes" | "runSpeed" | "remainingQty"> | null;
  /** Counted, less the pauses. */
  readonly seconds: number;
  /** Of the pause going on; 0 when it isn't paused. */
  readonly pausedFor: number;
  readonly now: Date;
}): LongClock | null => {
  const { timer, job, seconds, pausedFor, now } = clock;
  const planned = plannedMinutes(timer.kind, job);
  const expected =
    planned !== null
      ? Math.max(NORMAL_SECONDS, planned * 60 * FAR_OVER)
      : timer.kind === "setup"
        ? NORMAL_SECONDS
        : timer.kind === "run"
          ? SHIFT_SECONDS
          : FORGOTTEN_SECONDS;
  const on = seconds + pausedFor;
  const overnight = on > SHIFT_SECONDS && businessDate(timer.startedAt) < businessDate(now);
  return seconds > expected || on > FORGOTTEN_SECONDS || overnight
    ? { plannedMinutes: planned === null ? null : Math.round(planned) }
    : null;
};
