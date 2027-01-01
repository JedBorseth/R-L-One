import type { DriverDay, Trip } from "@rl-one/domain";

/**
 * Whether `day`, without a stop of `trip`, says the office took it off: the trip is there without
 * it, or the whole trip has gone from its own day. A trip of another day may only have dropped out
 * of sight at midnight.
 */
export const saysOffTrip = (day: DriverDay, trip: Pick<Trip, "tripNo" | "tripDate">) =>
  day.date === trip.tripDate || day.trips.some((t) => t.tripNo === trip.tripNo);
