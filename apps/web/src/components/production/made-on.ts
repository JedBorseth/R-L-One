import { longHours, plantNoon } from "@rl-one/domain";
import { daysBetween, formatDate, todayIso } from "@/lib/format";

/**
 * Today's is booked now; an earlier day's (yesterday's paper typed in this morning) at midday that
 * day.
 */
export const madeOnPayload = (madeOn: string): { readonly bookedAt?: Date } =>
  madeOn === "" || madeOn === todayIso() ? {} : { bookedAt: plantNoon(madeOn) };

export const madeOnText = (madeOn: string): string =>
  madeOn === "" || madeOn === todayIso() ? "" : ` for ${formatDate(madeOn)}`;

export const madeOnProblem = (madeOn: string): string | null =>
  madeOn === ""
    ? "Enter the day it was made."
    : madeOn > todayIso()
      ? "The day it was made can't be in the future."
      : null;

/** Rush work is often run first and its job raised a few days later: that is never asked about. */
const RAISED_LATE_DAYS = 7;

/**
 * The work would be on a day long before its job was raised, most often last year's date typed in
 * January. Null when it looks right.
 */
export const madeOnDoubt = (
  madeOn: string,
  jobs: ReadonlyArray<{ readonly woNo: number; readonly raisedOn?: string | undefined }>,
): string | null => {
  const early = new Map(
    jobs.flatMap((j) =>
      j.raisedOn !== undefined && daysBetween(madeOn, j.raisedOn) > RAISED_LATE_DAYS
        ? [[j.woNo, j.raisedOn] as const]
        : [],
    ),
  );
  const [first] = early;
  if (first === undefined) return null;
  return early.size === 1
    ? `Made on ${formatDate(madeOn)} is before job ${first[0]} was raised, on ${formatDate(first[1])}.`
    : `Made on ${formatDate(madeOn)} is before ${early.size} of these jobs were raised: ${[
        ...early.keys(),
      ].join(", ")}.`;
};

export interface BookingToDoubt {
  readonly woNo: number;
  readonly raisedOn?: string | undefined;
  readonly hours: ReadonlyArray<number | undefined>;
}

/**
 * Its day (`madeOnDoubt`), or more than a day's hours, which a correction is asked about too. Null
 * when it looks right.
 */
export const bookingDoubt = (
  madeOn: string,
  lines: ReadonlyArray<BookingToDoubt>,
): string | null => {
  const long = lines.flatMap((line) => {
    const said = longHours(Math.max(0, ...line.hours.map((h) => h ?? 0)));
    return said === null ? [] : [{ woNo: line.woNo, said }];
  });
  const [first] = long;
  const hours =
    first === undefined
      ? null
      : lines.length === 1
        ? first.said
        : long.length === 1
          ? `Job ${first.woNo}: ${first.said}`
          : `${long.length} of these lines have more than a day's hours: job ${[
              ...new Set(long.map((l) => l.woNo)),
            ].join(", ")}.`;
  return [madeOnDoubt(madeOn, lines), hours].filter((said) => said !== null).join(" ") || null;
};
