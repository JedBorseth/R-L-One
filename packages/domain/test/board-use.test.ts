import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { blanksOnSheet } from "../src/BoardDecision.ts";
import { boardUse, jobSheetsOf, sheetsOfBoard } from "../src/BoardUse.ts";
import { BoardOveragePct } from "../src/Company.ts";
import { type JobBoardLayout, withOverage } from "../src/Production.ts";

/** 1,000 blanks of 24 x 40 inches, counted two out of a 48 x 40 inch sheet: 500 sheets. */
const layout: JobBoardLayout = {
  blankWidth16ths: 384,
  blankLength16ths: 640,
  rotate: false,
  blanks: 1000,
  sheetWidth16ths: 768,
  sheetLength16ths: 640,
  numberUp: 2,
  otherSheets: 0,
};
const sheet = (width16ths: number | null, length16ths: number | null) => ({
  width16ths,
  length16ths,
});

describe("boardUse", () => {
  it("gives the number out, % used and sheets needed of another sheet", () => {
    const use = boardUse(layout, 500, sheet(784, 1300), false);
    const fit = blanksOnSheet(384, 640, 784, 1300, false);
    expect(use).toMatchObject({ up: 4, needed: 250, problem: null });
    expect(use.usedPct).toBe(fit.usedPct);
    // One out takes a sheet a blank.
    expect(boardUse(layout, 500, sheet(400, 700), false)).toMatchObject({ up: 1, needed: 1000 });
  });

  it("turns the blank only when it may turn", () => {
    const turned = sheet(640, 384);
    expect(boardUse(layout, 500, turned, false)).toEqual({
      up: null,
      usedPct: null,
      needed: null,
      fits: 0,
      problem: "does_not_fit",
    });
    expect(boardUse({ ...layout, rotate: true }, 500, turned, false)).toMatchObject({
      up: 1,
      usedPct: 100,
    });
  });

  it("keeps the job's own count on its own sheet, and on board of that size", () => {
    for (const own of [true, false]) {
      expect(boardUse(layout, 500, sheet(768, 640), own)).toMatchObject({
        up: 2,
        usedPct: 100,
        needed: 500,
      });
    }
    // Cut one out where two fit: half the sheet is used, not all of it.
    expect(boardUse({ ...layout, numberUp: 1 }, 1000, sheet(768, 640), true)).toMatchObject({
      up: 1,
      usedPct: 50,
      needed: 1000,
    });
    // More out than the sizes give: the item's number, and no made-up % used.
    expect(boardUse({ ...layout, numberUp: 3 }, 334, sheet(768, 640), true)).toEqual({
      up: 3,
      usedPct: null,
      needed: 334,
      fits: 2,
      problem: "item_differs",
    });
  });

  it("says what is not known instead of a number", () => {
    const unknown = { up: null, usedPct: null, needed: null, fits: null };
    expect(boardUse(layout, 500, sheet(null, null), false)).toEqual({
      ...unknown,
      problem: "sheet_unknown",
    });
    expect(boardUse({ ...layout, blankWidth16ths: null }, 500, sheet(784, 1300), false)).toEqual({
      ...unknown,
      problem: "blank_unknown",
    });
    // A second component's sheets can't be counted from the main blank.
    expect(boardUse({ ...layout, otherSheets: 100 }, 600, sheet(784, 1300), false)).toMatchObject({
      up: 4,
      needed: null,
    });
  });
});

describe("sheets of a board for the job's sheets", () => {
  const four = boardUse(layout, 500, sheet(784, 1300), false);

  it("takes fewer of a board with more out, overage included", () => {
    expect(sheetsOfBoard(525, four, 500, 5)).toBe(withOverage(250, 5));
    expect(sheetsOfBoard(500, four, 500, 0)).toBe(250);
    expect(jobSheetsOf(250, four, 500, 0)).toBe(500);
    // What is left after some went out.
    expect(sheetsOfBoard(301, four, 500, 0)).toBe(151);
  });

  it("keeps the job's count when the board's is not known", () => {
    expect(sheetsOfBoard(525, null, 500, 5)).toBe(525);
    expect(sheetsOfBoard(500, boardUse(layout, 500, sheet(null, null), false), 500, 0)).toBe(500);
  });
});

describe("the overage chosen", () => {
  it("is 0 to 10 percent", () => {
    const ok = Schema.is(BoardOveragePct);
    expect([0, 5, 7.5, 10].every(ok)).toBe(true);
    expect([-1, 10.01, Number.NaN].some(ok)).toBe(false);
  });

  it("rounds the sheets up", () => {
    expect([0, 5, 7.5, 10].map((pct) => withOverage(401, pct))).toEqual([401, 422, 432, 442]);
  });
});
