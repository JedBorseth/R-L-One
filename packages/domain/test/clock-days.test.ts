import { describe, expect, it } from "vitest";
import { clockDays, plantInstant } from "../src/index.ts";

const at = (wall: string) => plantInstant(wall)!;
const days = (
  from: string,
  to: string,
  pauses: ReadonlyArray<readonly [string, string | null]> = [],
) =>
  clockDays({
    startedAt: at(from),
    stoppedAt: at(to),
    pauses: pauses.map(([start, end]) => ({
      startedAt: at(start),
      endedAt: end === null ? null : at(end),
    })),
  }).map((d) => [d.day, d.seconds / 3600]);

describe("a clock's time on each day at the plant", () => {
  it("is all on one day until midnight there, whatever the date is elsewhere", () => {
    // Both are 1 January in UTC.
    expect(days("2026-12-31T18:00", "2026-12-31T23:59")).toEqual([["2026-12-31", 5 + 59 / 60]]);
    expect(days("2027-01-01T00:00", "2027-01-01T02:00")).toEqual([["2027-01-01", 2]]);
  });

  it("is cut at midnight over the year end, and at each one it runs past", () => {
    expect(days("2026-12-31T21:00", "2027-01-01T02:00")).toEqual([
      ["2026-12-31", 3],
      ["2027-01-01", 2],
    ]);
    expect(days("2026-12-30T23:00", "2027-01-01T01:30")).toEqual([
      ["2026-12-30", 1],
      ["2026-12-31", 24],
      ["2027-01-01", 1.5],
    ]);
    const [first] = clockDays({
      startedAt: at("2026-12-31T21:00"),
      stoppedAt: at("2027-01-01T02:00"),
      pauses: [],
    });
    expect(first.until).toEqual(new Date(at("2027-01-01T00:00").getTime() - 1));
  });

  it("leaves pauses out on the day they were, and a day it only stood paused", () => {
    expect(
      days("2026-12-31T21:00", "2027-01-01T02:00", [["2026-12-31T23:30", "2027-01-01T00:30"]]),
    ).toEqual([
      ["2026-12-31", 2.5],
      ["2027-01-01", 1.5],
    ]);
    expect(days("2026-12-30T23:00", "2027-01-01T01:00", [["2026-12-31T00:00", null]])).toEqual([
      ["2026-12-30", 1],
      ["2027-01-01", 0],
    ]);
  });

  it("keeps the day it stopped, even with nothing on it", () => {
    expect(days("2026-12-31T22:00", "2027-01-01T00:00")).toEqual([
      ["2026-12-31", 2],
      ["2027-01-01", 0],
    ]);
  });

  it("follows the plant's clocks in the winters they still changed", () => {
    expect(days("2025-12-31T23:00", "2026-01-01T01:00")).toEqual([
      ["2025-12-31", 1],
      ["2026-01-01", 1],
    ]);
  });
});
