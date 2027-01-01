import { describe, expect, it } from "vitest";
import { amendDoubt } from "../src/components/production/reverse-receipt-dialog.tsx";
import { halfSize, sizeProblem } from "../src/components/specs/spec-format.tsx";
import { cutOff } from "../src/lib/cut-paste.ts";
import { recordNo } from "../src/lib/record-no.ts";
import { string } from "../src/lib/search-params.ts";
import { longHours, surprising } from "../src/lib/surprising.ts";

describe("a quantity that is probably a slip", () => {
  const inStock = (n: string) => `the ${n} in stock`;

  it("is asked about, with the figures, past ten times what the record explains", () => {
    expect(surprising(4_000, 400, inStock)).toBeNull();
    expect(surprising(-4_001, 400, inStock)).toBe("4,001 is 10 times the 400 in stock.");
    expect(surprising(100_000, 0, inStock)).toBeNull();
    expect(surprising(100_001, 0, inStock)).toContain("nothing on record");
    expect(longHours(24)).toBeNull();
    expect(longHours(80)).toBe("80 hours is more than a day.");
  });

  it("compares an amended receipt with what the job made", () => {
    const receipt = { netQuantity: 40, quantity: 40 };
    const facts = { bookedToStockQty: 40, madeQty: 42 };
    expect(amendDoubt(receipt, 42, facts)).toBeNull();
    expect(amendDoubt(receipt, 4_000, facts)).toContain("4,000 in stock from this job");
    expect(amendDoubt(receipt, 4_000, null)).toContain("100 times the 40 booked");
    expect(amendDoubt(receipt, 10, null)).toBeNull();
  });
});

describe("a typed size", () => {
  it.each(["18 5/16", "18.3125", "18.31", "18.3", "9", "", "0", "0.0625"])(
    "takes %j as the sixteenth it is",
    (typed) => expect(sizeProblem(typed)).toBeUndefined(),
  );

  it.each([
    ["9.03", "enter 9 or 9.0625"],
    ["0.0001", undefined],
    ["0.03", "enter 0.0625"],
    ["99999999", "over 1,000 inches"],
    ["wide", "Enter inches"],
  ] as const)("asks about %j", (typed, says) => {
    const problem = sizeProblem(typed);
    if (says === undefined) expect(problem).toBeDefined();
    else expect(problem).toContain(says);
  });

  it("wants a width with its length", () => {
    expect(halfSize("24", "")).toBeDefined();
    expect(halfSize("24", "18")).toBeUndefined();
    expect(halfSize("", "0")).toBeUndefined();
  });
});

describe("what a page is opened or filled with", () => {
  it("counts what a box has no room for, over what is marked in it", () => {
    expect(cutOff({ value: "", from: 0, to: 0 }, "x".repeat(73), 60)).toBe(13);
    expect(cutOff({ value: "x".repeat(50), from: 0, to: 50 }, "x".repeat(60), 60)).toBe(0);
  });

  it("has no record of a number the database can't hold, and no NUL in a search", () => {
    expect(recordNo("10239")).toBe(10239);
    expect(recordNo("99999999999999")).toBeNaN();
    expect(string("a\0b")).toBe("ab");
  });
});
