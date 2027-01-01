import { describe, expect, it } from "vitest";
import { type Period, periodDays, periodOf, periods } from "@/lib/periods";

const all = (today: string) =>
  Object.fromEntries(
    periods.map((p) => {
      const { from, to } = periodDays(p, today);
      return [p, `${from} ${to}`];
    }),
  );

describe("the periods a From and To are set to", () => {
  it("reaches back over the new year", () => {
    expect(all("2027-01-01")).toEqual({
      week: "2026-12-28 2027-01-03",
      month: "2027-01-01 2027-01-31",
      "last-month": "2026-12-01 2026-12-31",
      year: "2027-01-01 2027-12-31",
      "last-year": "2026-01-01 2026-12-31",
    });
  });

  it("ends months on their last day, and starts a week on its Monday", () => {
    expect(all("2028-03-31")["last-month"]).toBe("2028-02-01 2028-02-29");
    // A Sunday and the Monday after it.
    expect(all("2027-01-03").week).toBe("2026-12-28 2027-01-03");
    expect(all("2027-01-04").week).toBe("2027-01-04 2027-01-10");
  });

  it("names the period two dates are, whole or so far", () => {
    const today = "2027-02-10";
    for (const period of periods) {
      const { from, to } = periodDays(period, today);
      expect(periodOf(from, to, today)).toBe(period);
    }
    const is = (from?: string, to?: string, on = today): Period | null => periodOf(from, to, on);
    expect(is("2027-02-01", today)).toBe("month");
    expect(is("2027-01-01", today)).toBe("year");
    expect(is("2027-02-02", today)).toBeNull();
    expect(is("2027-02-01")).toBeNull();
    expect(is()).toBeNull();
    // A report opened on New Year's Day is of the month, until the year is asked for.
    expect(is("2027-01-01", "2027-01-01", "2027-01-01")).toBe("month");
    expect(is("2027-01-01", "2027-12-31", "2027-01-01")).toBe("year");
  });
});
