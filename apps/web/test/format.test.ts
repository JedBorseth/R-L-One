import { describe, expect, it } from "vitest";
import { formatDate, formatLongDate } from "../src/lib/format.ts";

describe("formatDate", () => {
  it("shows an instant's date in Vancouver, not in UTC", () => {
    // 5:30 p.m. on December 24 in Vancouver, already the 25th in UTC.
    const evening = new Date("2026-12-25T01:30:00Z");
    expect(formatDate(evening)).toBe("12/24/26");
    expect(formatLongDate(evening)).toBe("Dec 24, 2026");
    expect(formatDate("2026-12-25")).toBe("12/25/26");
    expect(formatDate(null)).toBe("—");
  });
});
