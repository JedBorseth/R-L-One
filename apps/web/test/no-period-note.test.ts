import { expect, it } from "vitest";
import { monthsWithoutPeriod } from "../src/components/finance/closed-date.tsx";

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
