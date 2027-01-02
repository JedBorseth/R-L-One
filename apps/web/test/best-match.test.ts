import { describe, expect, it } from "vitest";
import { bestFirst } from "../src/lib/best-match.ts";

/** Made-up boards, the quote's own first, as the list of boards on Convert to order has them. */
const boards: ReadonlyArray<ReadonlyArray<string>> = [
  ["ECT 32 C", "stock sheet", "ZZ-32C-4", "36 x 174"],
  ["ECT 32 C", "stock sheet", "ZZ-32C-5", "44 x 60"],
  ["ECT 32 C", "ZZ Canada Mill", "ZZCAN"],
  ["ECT 32 B", "ZZ Crown Mill", "ZZCRN"],
  ["ECT 44 BC", "ZZ Crown Mill", "ZZCRN"],
  ["ECT 44 B", "ZZ Canada Mill", "ZZCAN"],
  ["ECT 44 C", "ZZ Crown Mill", "ZZCRN"],
  ["ECT 44 C", "stock sheet", "ZZ-44C-1", "28.75 x 66.25"],
  ["ECT 44 C", "stock sheet", "ZZ-44C-2", "48 x 96"],
];
const found = (typed: string, rows = boards) =>
  bestFirst(rows, typed, (row) => row).map((row) => rows.indexOf(row));

describe("the best match first, whichever group it is in", () => {
  it("lists every row as it was while nothing is typed", () => {
    expect(found("")).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(found("  ")).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it("puts the grade typed first, never one whose letters are only scattered", () => {
    // The 44 x 60 sheet holds all three words, so it is listed, under the ECT 44 C boards.
    expect(found("ECT 44 C")).toEqual([6, 7, 8, 1]);
    expect(found("ect 32 b")).toEqual([3]);
    expect(found("44 C")).toEqual([6, 7, 8, 1]);
    // Two have it in their part number, one in its grade with a space.
    expect(found("44c")).toEqual([7, 8, 6]);
  });

  it("takes the words in any order, a grade that has them all first", () => {
    expect(found("44 ECT C")).toEqual([6, 7, 8, 1]);
    expect(found("crown 44 c")).toEqual([6]);
    // A B flute, not the start of a name.
    expect(found("b 44 ect")).toEqual([5]);
  });

  it("puts a whole word before the start of one", () => {
    expect(found("ECT 44 B")).toEqual([5, 4]);
  });

  it("finds a size typed either way, and a supplier or part number", () => {
    for (const typed of ["48 x 96", "48x96", "48 × 96", "48X96"]) expect(found(typed)).toEqual([8]);
    expect(found("ect 44 c 48x96")).toEqual([8]);
    expect(found("zz-44c-2")).toEqual([8]);
    expect(found("zz44c2")).toEqual([8]);
    expect(found("zzcan")).toEqual([2, 5]);
  });

  it("keeps equal matches in the order they came", () => {
    expect(found("ect 32 c")).toEqual([0, 1, 2]);
    expect(found("crown")).toEqual([3, 4, 6]);
  });

  it("puts a part number typed in full before one that only starts with it", () => {
    const parts = [["ZZ-10-LID", "Lid"], ["ZZ-100"], ["ZZ-10", "Tray"]];
    expect(found("zz-10", parts)).toEqual([2, 0, 1]);
  });

  it("lists nothing when no row holds it", () => {
    expect(found("ECT 99 C")).toEqual([]);
  });
});
