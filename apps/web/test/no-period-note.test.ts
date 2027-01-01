import { expect, it } from "vitest";
import { monthsWithoutPeriod, yearsNeededTo } from "../src/components/finance/closed-date.tsx";

it("names the months after the last account year, once each and in order", () => {
  const last = "2026-12-31";
  expect(monthsWithoutPeriod(last, ["2026-12-31", "2026-02-01"])).toEqual([]);
  expect(
    monthsWithoutPeriod(last, ["2027-02-03", "2027-01-01", "2026-12-31", "2027-01-31"]),
  ).toEqual(["January 2027", "February 2027"]);
  // A date half typed says nothing, and neither does a company with no calendar.
  expect(monthsWithoutPeriod(last, ["", "2027-01"])).toEqual([]);
  expect(monthsWithoutPeriod(null, ["2027-01-01"])).toEqual([]);
});

it("says how far the account years must go when next year is not enough", () => {
  const nextYearEnds = "2027-12-31";
  expect(yearsNeededTo(nextYearEnds, ["2027-01-01", "2027-12-31", ""])).toBeNull();
  expect(yearsNeededTo(nextYearEnds, ["2031-01-15", "2027-01-01"])).toBe("2031");
  expect(yearsNeededTo(null, ["2031-01-15"])).toBeNull();
});
