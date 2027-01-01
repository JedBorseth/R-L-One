import type { DriverDay, IsoDate, Trip } from "@rl-one/domain";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { measureClock, officeNow } from "../src/components/driver/clock.ts";
import { saysOffTrip } from "../src/components/driver/off-trip.ts";
import { timeOnTrip } from "../src/components/trips/recorded-time.ts";

const day = (date: string, trips: ReadonlyArray<number> = [], now?: Date): DriverDay => ({
  date: date as IsoDate,
  driver: null,
  collectionTrips: [],
  trips: trips.map((tripNo) => ({ tripNo }) as Trip),
  ...(now ? { now } : {}),
});

describe("the time a stop was made", () => {
  it("has its date only when that is not the trip's day", () => {
    // The plant is 7 or 8 hours behind UTC: before its midnight and after it, either way.
    expect(timeOnTrip(new Date("2027-01-01T06:30:00Z"), "2026-12-31")).not.toContain("/");
    expect(timeOnTrip(new Date("2027-01-01T08:30:00Z"), "2026-12-31")).toMatch(/^01\/01\/27 /);
    expect(timeOnTrip(new Date("2027-01-01T08:30:00Z"), "2027-01-01")).not.toContain("/");
  });
});

describe("a BOL with its form open that the day no longer has", () => {
  const trip = { tripNo: 7, tripDate: "2026-12-31" as IsoDate };
  it("is off the trip when the trip is there without it, or is gone from its own day", () => {
    expect(saysOffTrip(day("2026-12-31", [7]), trip)).toBe(true);
    expect(saysOffTrip(day("2027-01-01", [7]), trip)).toBe(true);
    expect(saysOffTrip(day("2026-12-31", [8]), trip)).toBe(true);
  });
  it("is not, as far as anyone knows, when a new day has dropped the trip", () => {
    expect(saysOffTrip(day("2027-01-01", [8]), trip)).toBe(false);
  });
});

describe("a phone with a wrong clock", () => {
  const phone = new Date("2027-01-01T08:04:00Z");
  beforeEach(() => void vi.useFakeTimers({ now: phone, toFake: ["Date"] }));
  afterEach(() => void vi.useRealTimers());

  it("signs receipts by RL One's clock once a day has come", () => {
    const office = new Date("2027-01-01T10:09:00Z");
    const loaded = day("2027-01-01", [], office);
    measureClock(loaded);
    expect(officeNow()).toEqual(office);
    // The same answer looked at again an hour on says nothing new.
    vi.setSystemTime(phone.getTime() + 3_600_000);
    measureClock(loaded);
    expect(officeNow()).toEqual(new Date(office.getTime() + 3_600_000));
    // Seconds are the time the answer took: a right clock is left alone.
    measureClock(day("2027-01-01", [], new Date(Date.now() - 4_000)));
    expect(officeNow()).toEqual(new Date());
  });
});
