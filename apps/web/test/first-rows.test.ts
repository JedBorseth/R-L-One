import { describe, expect, it } from "vitest";
import { firstRows } from "../src/lib/first-rows.ts";

const groups = [
  { key: "a", rows: [1, 2, 3] },
  { key: "b", rows: [4, 5] },
  { key: "c", rows: [6] },
];

describe("the first rows of a long table", () => {
  it("stops part-way through a group, which keeps all its rows for its heading and subtotal", () => {
    expect(firstRows(groups, 4)).toEqual([
      { key: "a", rows: [1, 2, 3], drawn: [1, 2, 3] },
      { key: "b", rows: [4, 5], drawn: [4] },
    ]);
  });

  it("leaves out the heading of a group with no row to draw", () => {
    expect(firstRows(groups, 3).map((g) => g.key)).toEqual(["a"]);
  });

  it("draws every row in order when there is room for them all", () => {
    for (const limit of [6, 100, Number.POSITIVE_INFINITY]) {
      const shown = firstRows(groups, limit);
      expect(shown.flatMap((g) => g.drawn)).toEqual([1, 2, 3, 4, 5, 6]);
      expect(shown.every((g) => g.drawn.length === g.rows.length)).toBe(true);
    }
    expect(firstRows([], 100)).toEqual([]);
  });
});
