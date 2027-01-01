import { businessDate } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import {
  dateLimitProblem,
  partAt,
  plantToday,
  readDate,
  shownDate,
  stepDate,
  wholeDate,
} from "@/lib/typed-date";

const NEW_YEAR = "2027-01-01";
const LATE_DECEMBER = "2026-12-30";
const MID_YEAR = "2027-06-15";

const iso = (text: string, today = NEW_YEAR) => readDate(text, today)?.iso;
const problem = (text: string, today = NEW_YEAR) => readDate(text, today)?.problem;

describe("a typed date", () => {
  it.each([
    "1/15/27",
    "1/15/2027",
    "01/15/27",
    "01/15/2027",
    "1-15-27",
    "1.15.27",
    "1 15 27",
    "011527",
    "01152027",
    "20270115",
    "2027-01-15",
    "2027-1-15",
    "1/15",
    "0115",
    " 1/15/27 ",
  ])("reads %s as January 15, 2027", (text) => {
    for (const today of [NEW_YEAR, LATE_DECEMBER, MID_YEAR]) {
      expect(iso(text, today)).toBe("2027-01-15");
    }
  });

  it("gives a date with no year the one nearest to today", () => {
    expect(iso("12/31", NEW_YEAR)).toBe("2026-12-31");
    expect(iso("12/01", NEW_YEAR)).toBe("2026-12-01");
    expect(iso("1/4", NEW_YEAR)).toBe("2027-01-04");
    expect(iso("1/4", LATE_DECEMBER)).toBe("2027-01-04");
    expect(iso("12/31", LATE_DECEMBER)).toBe("2026-12-31");
    expect(iso("12/31", MID_YEAR)).toBe("2026-12-31");
    expect(iso("12/1", MID_YEAR)).toBe("2027-12-01");
    expect(iso("1/4", MID_YEAR)).toBe("2027-01-04");
    expect(iso("6/15", MID_YEAR)).toBe("2027-06-15");
  });

  it("shows the year it chose the way the rest is typed", () => {
    expect(readDate("12/31", NEW_YEAR)).toMatchObject({ rest: "/26", settled: false });
    expect(readDate("1-4", LATE_DECEMBER)).toMatchObject({ rest: "-27" });
    expect(readDate("0104", LATE_DECEMBER)).toMatchObject({ rest: "27" });
  });

  it("asks for the year when the nearest ones have no such day", () => {
    expect(problem("2/29", "2026-06-15")).toBe("Type the year too: not every year has a 02/29.");
    expect(iso("2/29", MID_YEAR)).toBe("2028-02-29");
    expect(iso("2/29", "2028-01-10")).toBe("2028-02-29");
    expect(iso("2/29/28", MID_YEAR)).toBe("2028-02-29");
  });

  it("holds a date back while typing on could make it another", () => {
    for (const text of ["1/1", "1/15", "1/15/20", "011520", "2027-01-1"]) {
      expect(readDate(text, NEW_YEAR)).toMatchObject({ settled: false });
    }
    for (const text of ["1/15/27", "1/15/2027", "011527", "2027-01-15"]) {
      expect(readDate(text, NEW_YEAR)).toMatchObject({ settled: true });
    }
  });

  it("says to finish a date begun, and never guesses between two", () => {
    // "11527" could be 1/15/27 or 11/5/27.
    for (const text of ["1", "1/", "1/15/", "1/15/2", "1/15/202", "115", "11527", "2027-01"]) {
      expect(problem(text)).toBe("Finish the date, like 01/01/27.");
    }
  });

  it("refuses what is no date", () => {
    expect(problem("15/1/27")).toBe("There is no month 15. Type the month first, like 01/01/27.");
    expect(problem("1/32/27")).toBe("There is no day 32. Type a date like 01/01/27.");
    expect(problem("2/30/27")).toBe("There is no 02/30 in 2027.");
    expect(problem("1/15/0027")).toBe("Check the year 0027.");
    expect(problem("soon")).toBe(`"soon" isn't a date. Type one like 01/01/27.`);
  });

  it("reads back what a box shows", () => {
    for (const day of ["2026-12-31", "2020-01-31", "1999-07-04", "2100-02-28"]) {
      expect(iso(shownDate(day))).toBe(day);
      expect(readDate(wholeDate(day), NEW_YEAR)).toMatchObject({ iso: day, settled: true });
    }
    expect(readDate("  ", NEW_YEAR)).toBeNull();
  });

  it("knows the plant's day", () => {
    for (const at of ["2026-12-31T23:30:00Z", "2027-01-01T06:59:00Z", "2027-07-01T07:00:00Z"]) {
      expect(plantToday(Date.parse(at))).toBe(businessDate(new Date(at)));
    }
  });
});

it("says which dates a box with limits takes", () => {
  const limits = { min: "2026-12-01", max: NEW_YEAR };
  expect(dateLimitProblem("2026-12-31", limits)).toBeNull();
  expect(dateLimitProblem("2026-11-30", limits)).toBe("Enter 12/01/26 or later.");
  expect(dateLimitProblem("2027-01-02", limits)).toBe("Enter 01/01/27 or earlier.");
});

it("moves the part of the date the cursor is in", () => {
  expect(partAt("01/15/27", 1)).toEqual({ part: "month", start: 0, end: 2 });
  expect(partAt("01/15/27", 5)).toEqual({ part: "day", start: 3, end: 5 });
  expect(partAt("01/15/27", 8)).toEqual({ part: "year", start: 6, end: 8 });
  expect(stepDate("2026-12-31", "day", 1)).toBe("2027-01-01");
  expect(stepDate("2027-01-31", "month", 1)).toBe("2027-02-28");
  expect(stepDate("2027-01-15", "month", -1)).toBe("2026-12-15");
  expect(stepDate("2028-02-29", "year", -1)).toBe("2027-02-28");
});
