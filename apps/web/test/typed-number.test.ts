import { describe, expect, it } from "vitest";
import {
  asTyped,
  limitProblem,
  type NumberKind,
  readTyped,
  refusedText,
  wasRefused,
} from "../src/lib/typed-number.ts";

const value = (typed: string, kind: NumberKind = "number") => readTyped(typed, kind)?.value;
const problem = (typed: string, kind: NumberKind = "number") => readTyped(typed, kind)?.problem;

describe("a number box", () => {
  it("reads a number however it is written", () => {
    expect(value("1250")).toBe(1250);
    expect(value("1,250")).toBe(1250);
    expect(value(" $1,234.50 ")).toBe(1234.5);
    expect(value("1 000")).toBe(1000);
    expect(value("$1 000")).toBe(1000);
    expect(value(".5")).toBe(0.5);
    expect(value("-3")).toBe(-3);
    expect(readTyped("1,234.50", "number")?.text).toBe("1234.50");
    expect(readTyped("  ", "number")).toBeNull();
  });

  it("never drops characters and carries on", () => {
    // Each of these once came out as the digits run together, or as the part before the slip.
    for (const typed of [
      "1 1/2",
      "1/2",
      "1,25",
      "1 2",
      "12a",
      "1.2.3",
      "1e5",
      "5'",
      "10%",
      "3-4",
    ]) {
      expect(value(typed), typed).toBeNull();
      // Nor can a screen that does its own reading make a number of what it is given.
      expect(Number(refusedText(typed).replace(/[$,\s]/g, "")), typed).toBeNaN();
    }
  });

  it("tells what it refused from words a screen puts in the box", () => {
    // Taken for something typed, these stopped every Save on the page.
    for (const words of ["no cost", "—", "auto", ""]) expect(wasRefused(words), words).toBe(false);
    for (const typed of ["abc", "1 1/2", "no cost"]) {
      const kept = refusedText(typed);
      expect(wasRefused(kept), typed).toBe(true);
      expect(asTyped(kept), typed).toBe(typed);
      expect(refusedText(kept), typed).toBe(kept);
      expect(problem(kept), typed).toBe(problem(typed));
    }
  });

  it("says what to type instead of a fraction", () => {
    expect(problem("1 1/2")).toBe("Fractions aren't read here. For 1 1/2, type 1.5.");
    expect(problem("1/2", "whole")).toBe("Enter a whole number, without a fraction.");
  });

  it("takes no part of a whole thing", () => {
    expect(value("20", "whole")).toBe(20);
    expect(value("20.0", "whole")).toBe(20);
    expect(value("2.5", "whole")).toBeNull();
  });

  it("reads thousands in an order quantity, and refuses one nobody orders", () => {
    expect(readTyped("2.5k", "quantity")?.text).toBe("2500");
    expect(value("2,500", "quantity")).toBe(2500);
    expect(value("2.5", "quantity")).toBeNull();
    expect(problem("99999999999", "quantity")).toBe(
      "99999999999 is too big. The most is 10,000,000.",
    );
    expect(value("2.5k")).toBeNull();
  });

  it("takes % only where it is a percentage", () => {
    expect(value("12.5 %", "percent")).toBe(12.5);
    expect(value("12.5%")).toBeNull();
  });
});

describe("a size box", () => {
  it("reads fractions as people write them, and gives decimals", () => {
    for (const typed of ["9 1/2", "9-1/2", "9.5", '9.5"', '9 1/2"', "9½", "9.5 in", " 9  1/2 "]) {
      expect(value(typed, "size"), typed).toBe(9.5);
    }
    expect(value("5/8", "size")).toBe(0.625);
    expect(readTyped("18 5/16", "size")?.text).toBe("18.3125");
  });

  it("refuses what is no size", () => {
    for (const typed of ["9 1/0", "9 5/4", '9"5', "9 x 12", "about 9"]) {
      expect(value(typed, "size"), typed).toBeNull();
    }
  });
});

describe("the limits of a number box in a form", () => {
  it("are those the browser would check", () => {
    expect(limitProblem(5, { min: 1, max: 10, step: 1 })).toBeNull();
    expect(limitProblem(0, { min: 1 })).toBe("Enter 1 or more.");
    expect(limitProblem(11, { max: 10 })).toBe("Enter 10 or less.");
    expect(limitProblem(2.5, {})).toBe("Enter a whole number.");
    expect(limitProblem(2.5, { step: "any" })).toBeNull();
    expect(limitProblem(0.1 + 0.2, { step: "0.01" })).toBeNull();
  });
});
