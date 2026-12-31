import { describe, expect, it } from "vitest";
import { formatDate, formatLongDate, formatMoney, formatMoneyIn } from "../src/lib/format.ts";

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

describe("formatMoney", () => {
  it("shows a dash for a sum with something in it that isn't a number", () => {
    const cad = { currencyCode: "CAD", exchangeRate: null };
    expect(formatMoney(Number("1 1/2") * 2)).toBe("—");
    expect(formatMoneyIn(Number.NaN, cad)).toBe("—");
    expect(formatMoneyIn(Number.NaN, { currencyCode: "USD", exchangeRate: 1.3 })).toBe("—");
    expect(formatMoneyIn(0, cad)).toBe("$0.00");
  });
});
