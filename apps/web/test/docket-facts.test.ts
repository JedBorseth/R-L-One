import { emptyBoardCombination } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import { boardLiner, isSolidBoard } from "@/components/production/docket-facts";

describe("the liner a docket names", () => {
  const withOutside = (paper: "white" | "mottled" | "coated" | "kraft" | null) => {
    const plain = emptyBoardCombination();
    return { ...plain, plies: plain.plies.map((p, i) => (i === 0 ? { ...p, paper } : p)) };
  };

  it("follows the item's own combination before the grade's words", () => {
    expect(boardLiner(null)).toBeNull();
    expect(boardLiner({ grade: "ECT 32 C" })).toBe("kraft");
    expect(boardLiner({ grade: "ECT 32 C", boardCombination: withOutside("mottled") })).toBe(
      "white",
    );
    expect(boardLiner({ grade: "ECT 32 C", boardCombination: withOutside("coated") })).toBe(
      "coated",
    );
    // A combination that doesn't say leaves the grade's word.
    expect(boardLiner({ grade: "ECT 32 B White", boardCombination: withOutside(null) })).toBe(
      "white",
    );
  });

  it("knows chipboard has none", () => {
    expect(isSolidBoard({ grade: "40pt chipboard", fluteCode: null })).toBe(true);
    expect(isSolidBoard({ grade: "ECT 32", fluteCode: "C" })).toBe(false);
    expect(isSolidBoard({ grade: "ECT 32", fluteCode: null })).toBe(false);
  });
});
