import { businessDate } from "@rl-one/domain";
import { dateTime, timeOfDay } from "@/lib/format";

/** When a stop was made, "4:28 p.m.", with its date when that is not the trip's own day. */
export const timeOnTrip = (at: Date, tripDate: string) =>
  businessDate(at) === tripDate ? timeOfDay(at) : dateTime(at);
