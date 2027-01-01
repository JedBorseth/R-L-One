import {
  dayEndMinute,
  isNextDay,
  minutesOfDay,
  plantMinute,
  type TransportSettings,
  type Trip,
  type TripClash,
  timeOfDay,
} from "@rl-one/domain";

/** Minutes after midnight at the plant on `day` that `at` is: past a day's worth for a later day. */
export const minutesInto = (day: string, at: Date): number =>
  (Date.parse(`${plantMinute(at)}:00Z`) - Date.parse(`${day}T00:00:00Z`)) / 60_000;

/** A time within the trip's own day or the night after it; null for one that is not about it. */
export const minuteOnTrip = (day: string, at: Date): number | null => {
  const minute = minutesInto(day, at);
  return minute >= 0 && minute < 2 * 24 * 60 ? minute : null;
};

/** How long a trip is taken to last when none of its places are on the map. */
const NO_ESTIMATE_MINUTES = 60;

/** What of a trip says when its truck and driver are on the road. */
export type TimedTrip = Pick<
  Trip,
  "tripNo" | "tripDate" | "truckCode" | "truckName" | "driverCode" | "driverName" | "departAt"
> & {
  readonly status: string;
  readonly estimate: Trip["estimate"];
  /** Stops it makes. */
  readonly calls: number;
};

export const timedTrip = (t: Trip): TimedTrip => ({
  ...t,
  calls: t.stops.length + t.lines.length + t.pickups.length,
});

/** When a trip leaves and is back, in minutes after midnight on its day. */
export const tripSpan = (
  trip: TimedTrip,
  settings: Pick<TransportSettings, "departAt" | "stopMinutes">,
): readonly [number, number] => {
  const start = minutesOfDay(trip.estimate?.leavesAt ?? trip.departAt ?? settings.departAt);
  if (trip.estimate) {
    const back = minutesOfDay(trip.estimate.backAt) + (trip.estimate.backNextDay ? 24 * 60 : 0);
    return [start, back];
  }
  return [start, start + Math.max(trip.calls * settings.stopMinutes, NO_ESTIMATE_MINUTES)];
};

const overlap = (a: readonly [number, number], b: readonly [number, number]) =>
  a[0] < b[1] && b[0] < a[1];

/**
 * Trips of one day that want the same driver on two trucks, or the same truck, at the same time.
 * A trip that is back clashes with nothing. Two trips of one truck with no leaving time set on
 * either are not a clash yet: they are its runs of the day, not timed so far.
 */
export const clashesOf = (
  trip: TimedTrip,
  day: ReadonlyArray<TimedTrip>,
  settings: Pick<TransportSettings, "departAt" | "stopMinutes">,
): Array<TripClash> => {
  if (trip.status === "done") return [];
  const span = tripSpan(trip, settings);
  return day.flatMap((other): Array<TripClash> => {
    if (other.tripNo === trip.tripNo || other.tripDate !== trip.tripDate) return [];
    if (other.status === "done") return [];
    const theirs = tripSpan(other, settings);
    if (!overlap(span, theirs)) return [];
    const at = {
      tripNo: other.tripNo,
      truckName: other.truckName,
      leavesAt: timeOfDay(theirs[0]),
      backAt: timeOfDay(theirs[1]),
      out: other.status === "dispatched",
    };
    if (other.truckCode === trip.truckCode) {
      const timed =
        trip.departAt !== null ||
        other.departAt !== null ||
        trip.status === "dispatched" ||
        other.status === "dispatched";
      return timed ? [{ kind: "truck", name: trip.truckName, ...at }] : [];
    }
    return trip.driverCode !== null && trip.driverCode === other.driverCode
      ? [{ kind: "driver", name: trip.driverName ?? trip.driverCode, ...at }]
      : [];
  });
};

/** `estimate`'s times of a trip back at `endMin`, by when the day's trucks are due back. */
export const backTimes = (
  endMin: number,
  startMin: number,
  day: Pick<TransportSettings, "departAt" | "dayEndsAt">,
) => ({
  backAt: timeOfDay(endMin),
  backNextDay: isNextDay(endMin),
  overMinutes: Math.max(0, Math.round(endMin - Math.max(dayEndMinute(day), startMin))),
});
