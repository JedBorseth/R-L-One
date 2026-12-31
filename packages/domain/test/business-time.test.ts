import { describe, expect, it } from "vitest";
import { plantTimeOfDay } from "../src/Access.ts";
import {
  businessDate,
  businessFormat,
  plantInstant,
  plantMinute,
  plantNoon,
} from "../src/Common.ts";

const clock = businessFormat("en-GB", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
const at = (instant: string) => clock.format(new Date(instant));

describe("the plant's date and time", () => {
  // British Columbia stopped changing its clocks on 8 March 2026: the plant is 7 hours behind
  // UTC all year. A runtime with older time zone rules puts it 8 hours behind in winter.
  it("is 7 hours behind UTC in winter, since the clocks stopped changing", () => {
    const halfPastMidnight = new Date("2026-12-25T07:30:00Z");
    expect(businessDate(halfPastMidnight)).toBe("2026-12-25");
    expect(plantTimeOfDay(halfPastMidnight)).toBe("00:30");
    expect(at("2027-01-15T20:00:00Z")).toBe("15/01/2027, 13:00");
    expect(at("2031-02-01T06:59:00Z")).toBe("31/01/2031, 23:59");
  });

  it("is 7 hours behind UTC in summer", () => {
    expect(businessDate(new Date("2026-07-01T06:59:00Z"))).toBe("2026-06-30");
    expect(at("2027-07-01T07:00:00Z")).toBe("01/07/2027, 00:00");
  });

  it("keeps the old clocks for times before the change", () => {
    expect(at("2026-01-15T07:30:00Z")).toBe("14/01/2026, 23:30");
    expect(at("2025-07-01T07:30:00Z")).toBe("01/07/2025, 00:30");
    expect(at("2025-12-25T08:00:00Z")).toBe("25/12/2025, 00:00");
  });

  it("goes from 1:59 to 3:00 on the night of the last change", () => {
    expect(at("2026-03-08T09:59:00Z")).toBe("08/03/2026, 01:59");
    expect(at("2026-03-08T10:00:00Z")).toBe("08/03/2026, 03:00");
  });
});

describe("a date and time typed at the plant", () => {
  const typed = (text: string) => plantInstant(text)?.toISOString();

  it("is 7 hours behind UTC all year, since the clocks stopped changing", () => {
    expect(typed("2026-12-31T14:48")).toBe("2026-12-31T21:48:00.000Z");
    expect(typed("2027-07-01T23:30")).toBe("2027-07-02T06:30:00.000Z");
    expect(plantNoon("2026-12-31").toISOString()).toBe("2026-12-31T19:00:00.000Z");
  });

  it("is 8 behind in the winters before that", () => {
    expect(typed("2026-01-15T14:48")).toBe("2026-01-15T22:48:00.000Z");
    expect(typed("2025-07-01T14:48")).toBe("2025-07-01T21:48:00.000Z");
    // The hour the clocks skipped on the last change is read as the one after it.
    expect(typed("2026-03-08T01:59")).toBe("2026-03-08T09:59:00.000Z");
    expect(typed("2026-03-08T03:00")).toBe("2026-03-08T10:00:00.000Z");
  });

  it("reads back what it shows", () => {
    for (const at of ["2026-12-31T21:48:00Z", "2026-01-15T07:30:00Z", "2027-07-01T07:00:00Z"]) {
      expect(plantInstant(plantMinute(new Date(at)))).toEqual(new Date(at));
    }
  });

  it("is nothing when it is not a time", () => {
    for (const text of ["", "2026-12-31", "2026-13-01T10:00", "soon"]) {
      expect(plantInstant(text)).toBeNull();
    }
  });
});
