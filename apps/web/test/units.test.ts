import { describe, expect, it } from "vitest";
import { boardSizeOf, parseBoardPartNo, sheetSizeText } from "../src/lib/units.ts";

describe("board sheet sizes", () => {
  it("shows width × length in inches with fractions", () => {
    expect(sheetSizeText(768, 1280)).toBe("48 × 80 in");
    expect(sheetSizeText(628, 1256)).toBe("39 1/4 × 78 1/2 in");
    expect(sheetSizeText(293, 1004)).toBe("18 5/16 × 62 3/4 in");
  });

  it("reads sixteenths from older board part numbers and inches from new ones", () => {
    expect(parseBoardPartNo("ZZ 23 B-0768x1280")).toEqual({
      grade: "ZZ 23 B",
      deckle16ths: 768,
      chop16ths: 1280,
    });
    expect(boardSizeOf("ZZ 23 B-0628x1256")).toBe("39 1/4 × 78 1/2 in");
    expect(boardSizeOf("ZZ 23 B-48x80")).toBe("48 × 80 in");
    expect(boardSizeOf("ZZ 23 B-39.25x78.5")).toBe("39 1/4 × 78 1/2 in");
    expect(boardSizeOf("ZZ 32 B W-48.0000 x80.0000")).toBe("48 × 80 in");
  });

  it("is null for a part that is not board", () => {
    expect(boardSizeOf("ZZ12345.001")).toBeNull();
    expect(boardSizeOf('ROLL ZZ KRAFT 42"')).toBeNull();
    expect(boardSizeOf(null)).toBeNull();
  });
});
