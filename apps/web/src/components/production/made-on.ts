import { plantNoon } from "@rl-one/domain";
import { formatDate, todayIso } from "@/lib/format";

/**
 * The day a booking's work was done: yesterday's paper typed in this morning counts on
 * yesterday in every report. Today's is booked now; an earlier day's at midday that day.
 */
export const madeOnPayload = (madeOn: string): { readonly bookedAt?: Date } =>
  madeOn === "" || madeOn === todayIso() ? {} : { bookedAt: plantNoon(madeOn) };

/** " for 12/30/26" after what was booked, when it was not today. */
export const madeOnText = (madeOn: string): string =>
  madeOn === "" || madeOn === todayIso() ? "" : ` for ${formatDate(madeOn)}`;

/** Why a "Made on" date can't be booked, or null. */
export const madeOnProblem = (madeOn: string): string | null =>
  madeOn === ""
    ? "Enter the day it was made."
    : madeOn > todayIso()
      ? "The day it was made can't be in the future."
      : null;
