import { describe, expect, it } from "vitest";
import {
  code128Bars,
  code128Symbols,
  code128Widths,
  PATTERN_COUNT,
  patternWidth,
} from "../src/lib/barcode.ts";
import {
  describePartNo,
  inchMm,
  inchText,
  parseBoardPartNo,
  scoresInches,
  scoresMm,
  sizeMm,
  toMm,
} from "../src/lib/units.ts";

describe("inches and millimetres", () => {
  it("prints sixteenths as decimal inches to 4 places and whole millimetres", () => {
    expect(inchText(244)).toBe("15.25");
    expect(inchText(1004)).toBe("62.75");
    expect(inchText(8)).toBe("0.5");
    expect(inchText(1)).toBe("0.0625");
    expect(inchText(307)).toBe("19.1875");
    expect(inchText(32)).toBe("2");
    expect(toMm(16)).toBe(25);
    expect(toMm(244)).toBe(387);
    expect(inchMm(293)).toBe("18.3125″ (465 mm)");
    expect(scoresInches([34, 225, 34])).toBe("2.125 – 14.0625 – 2.125″");
    expect(sizeMm([192, 160, 0])).toBe("305 × 254 mm");
    expect(scoresMm([34, 225, 34])).toBe("54 – 357 – 54 mm");
  });

  it("decodes the sheet size in a board part number", () => {
    expect(parseBoardPartNo("ECT 32 C-0244x1004")).toEqual({
      grade: "ECT 32 C",
      deckle16ths: 244,
      chop16ths: 1004,
    });
    expect(parseBoardPartNo("200247.001")).toBeNull();
    expect(describePartNo("ECT 32 C-0244x1004")).toBe("ECT 32 C · 15.25″ × 62.75″ (387 × 1594 mm)");
    expect(describePartNo("200247.001")).toBe("200247.001");
  });
});

describe("Code 128", () => {
  it("has 107 distinct patterns of 11 modules (the stop 13)", () => {
    expect(PATTERN_COUNT).toBe(107);
    for (let s = 0; s < 106; s++) expect(patternWidth(s)).toBe(11);
    expect(patternWidth(106)).toBe(13);
    // Every printable character draws a different symbol.
    const drawn = new Set<string>();
    for (let c = 32; c <= 126; c++) {
      drawn.add(code128Widths(String.fromCharCode(c)).slice(6, 12).join(""));
    }
    expect(drawn.size).toBe(95);
  });

  it("encodes set B with its check symbol", () => {
    // 104 + 17x1 + 18x2 + 19x3 = 214; 214 mod 103 = 8.
    expect(code128Symbols("123")).toEqual([104, 17, 18, 19, 8, 106]);
    expect(code128Widths("1").length).toBe(6 * 3 + 7);
    const { bars, total } = code128Bars("ZZ1");
    expect(total).toBe(10 + 11 * 5 + 13 + 10);
    expect(bars[0]).toEqual([10, 2]);
    expect(() => code128Symbols("é")).toThrow();
  });
});
