import { describe, expect, it } from "vitest";
import { plantTimeOfDay } from "../src/Access.ts";
import { businessDate, businessFormat } from "../src/Common.ts";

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
