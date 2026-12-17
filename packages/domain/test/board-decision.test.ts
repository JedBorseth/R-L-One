import { describe, expect, it } from "vitest";
import { blanksOnSheet, boardDifferences } from "../src/BoardDecision.ts";
import { stockSheetFit } from "../src/quoting/stock-sheets.ts";

describe("blanksOnSheet", () => {
  it("gives the number up and the % of the sheet the blanks use, from one layout", () => {
    // 18 5/16 x 46 on 48 x 96: 2 across, 2 down.
    const fit = blanksOnSheet(18.3125, 46, 48, 96, false);
    expect(fit).toMatchObject({ up: 4, across: 2, down: 2, turned: false });
    expect(fit.usedPct).toBeCloseTo((4 * 18.3125 * 46 * 100) / (48 * 96), 6);
    // The same as the quote's trim, the other way round.
    expect(fit.usedPct).toBeCloseTo(
      100 - stockSheetFit(48, 96, [{ w: 18.3125, l: 46 }], false).trimPct,
      6,
    );
  });

  it("uses the whole sheet when the blanks fill it", () => {
    expect(blanksOnSheet(12, 24, 48, 96, false)).toMatchObject({ up: 16, usedPct: 100 });
  });

  it("turns the blank only when it may and that fits more", () => {
    // 30 x 20 on 40 x 60: one way 1 x 3 = 3, turned 2 x 2 = 4.
    expect(blanksOnSheet(30, 20, 40, 60, false)).toMatchObject({ up: 3, turned: false });
    const turned = blanksOnSheet(30, 20, 40, 60, true);
    expect(turned).toMatchObject({ up: 4, turned: true });
    expect(turned.usedPct).toBeCloseTo(100, 6);
  });

  it("uses none of a sheet the blank does not fit", () => {
    expect(blanksOnSheet(50, 20, 48, 96, false)).toMatchObject({ up: 0, usedPct: 0 });
  });
});

describe("boardDifferences", () => {
  const item = { grade: "ECT 32 C", fluteCode: null };

  it("is empty for the item's own board, however it is written", () => {
    expect(boardDifferences(item, { grade: "32ECT C", fluteCode: null })).toEqual([]);
    expect(boardDifferences(item, { grade: "ECT 32", fluteCode: "C" })).toEqual([]);
  });

  it("names a different grade, flute or liner", () => {
    expect(boardDifferences(item, { grade: "ECT 44 B", fluteCode: null })).toEqual([
      "44 ECT, not 32 ECT",
      "B flute, not C",
    ]);
    expect(boardDifferences(item, { grade: "ECT 32 C White", fluteCode: null })).toEqual([
      "white, not kraft",
    ]);
    expect(boardDifferences(item, { grade: "ECT 32", fluteCode: null })).toEqual([
      "flute not known, item is C",
    ]);
  });

  it("compares special board as text", () => {
    expect(boardDifferences(item, { grade: "ECT 32 C WRA", fluteCode: null })).toEqual([
      "ECT 32 C WRA, not ECT 32 C",
    ]);
    const special = { grade: "ZZ Special C", fluteCode: null };
    expect(boardDifferences(special, { grade: "zz special c", fluteCode: null })).toEqual([]);
  });
});
