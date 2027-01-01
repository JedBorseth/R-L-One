import { clockDays, type JobOperation, LIMITS, type ProductionTimer } from "@rl-one/domain";
import { kindLabel } from "@/components/floor/kinds";
import { longClock } from "@/components/floor/long-clock";
import { minutesText } from "@/components/floor/pace";
import { dateTime, formatDate } from "@/lib/format";
import { endOn } from "@/lib/sentence";

/** A clock as the office is about to leave it: when it started, and when it stops or is read. */
export interface OfficeClock {
  readonly timer: Pick<
    ProductionTimer,
    "startedAt" | "elapsedSeconds" | "pausedSeconds" | "pausedAt"
  >;
  readonly kind: ProductionTimer["kind"];
  readonly startedAt: Date;
  readonly until: Date;
}

/**
 * What such a clock counts. Only the total of earlier pauses is known, not when they were, so
 * with one the time is exact only where none of it was moved: `about` says it may be off.
 */
export const clockCount = ({ timer, startedAt, until }: OfficeClock, moved: boolean) => {
  const between = (from: number, to: number) => Math.max(0, (to - from) / 1000);
  const end = until.getTime();
  // The server's clock when the timer was read: the start and all the time since, paused or not.
  const read = timer.startedAt.getTime() + (timer.elapsedSeconds + timer.pausedSeconds) * 1000;
  const pausedAt = timer.pausedAt?.getTime() ?? null;
  const pausedFor = pausedAt === null ? 0 : between(Math.max(pausedAt, startedAt.getTime()), end);
  const earlier = timer.pausedSeconds - (pausedAt === null ? 0 : between(pausedAt, read));
  return {
    seconds: Math.max(0, between(startedAt.getTime(), end) - pausedFor - earlier),
    pausedFor,
    about: moved && earlier >= 1,
  };
};

const totalText = ({ seconds, about }: { readonly seconds: number; readonly about: boolean }) =>
  `${about ? "about " : ""}${minutesText(seconds / 60)}`;

/**
 * "3 h 30 min", or for a clock on past midnight how much of it falls on each day, as it is booked:
 * "5 h: 3 h on 12/31/26 and 2 h on 01/01/27". Null where it is no time at all.
 */
export const clockText = (clock: OfficeClock, moved: boolean): string | null => {
  if (clock.until <= clock.startedAt) return null;
  const total = totalText(clockCount(clock, moved));
  const days = clockDays({ startedAt: clock.startedAt, stoppedAt: clock.until, pauses: [] });
  if (days.length === 1) return total;
  // Which day a pause was on isn't known here.
  if (clock.timer.pausedSeconds > 0) return `${total}, each day's share on its own day`;
  return days.length > 2
    ? `${total} over ${days.length} days, each day's share on its own day`
    : `${total}: ${days
        .map((d) => `${minutesText(d.seconds / 60)} on ${formatDate(d.day)}`)
        .join(" and ")}`;
};

/**
 * Why the office's stop or start leaves a clock that looks wrong, by the tablet's own rule
 * (`longClock`); null when it looks right, or when it is so long the server refuses it.
 */
export const clockDoubt = (
  clock: OfficeClock,
  moved: boolean,
  op: Pick<JobOperation, "setupMinutes" | "runSpeed" | "remainingQty"> | null,
): string | null => {
  const count = clockCount(clock, moved);
  const { seconds, pausedFor } = count;
  if (seconds > LIMITS.hours * 3600) return null;
  const long = longClock({
    timer: { kind: clock.kind, startedAt: clock.startedAt },
    job: op,
    seconds,
    pausedFor,
    now: clock.until,
  });
  if (long === null) return null;
  const what = kindLabel[clock.kind].toLowerCase();
  const planned =
    long.plannedMinutes === null ? "" : `, and ${minutesText(long.plannedMinutes)} was planned`;
  return endOn(
    `That is ${totalText(count)} of ${what}, on since ${dateTime(clock.startedAt)}${planned}`,
  );
};
