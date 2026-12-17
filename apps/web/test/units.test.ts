import { describe, expect, it } from "vitest";
import { inches, inchRange, size } from "../src/lib/format.ts";
import { boardSizeOf, parseBoardPartNo, sheetSizeText } from "../src/lib/units.ts";

describe("board sheet sizes", () => {
  it("shows width × length in decimal inches", () => {
    expect(sheetSizeText(768, 1280)).toBe("48 × 80 in");
    expect(sheetSizeText(628, 1256)).toBe("39.25 × 78.5 in");
    expect(sheetSizeText(293, 1004)).toBe("18.3125 × 62.75 in");
  });

  it("reads sixteenths from older board part numbers and inches from new ones", () => {
    expect(parseBoardPartNo("ZZ 23 B-0768x1280")).toEqual({
      grade: "ZZ 23 B",
      deckle16ths: 768,
      chop16ths: 1280,
    });
    expect(boardSizeOf("ZZ 23 B-0628x1256")).toBe("39.25 × 78.5 in");
    expect(boardSizeOf("ZZ 23 B-48x80")).toBe("48 × 80 in");
    expect(boardSizeOf("ZZ 23 B-39.25x78.5")).toBe("39.25 × 78.5 in");
    expect(boardSizeOf("ZZ 32 B W-48.0000 x80.0000")).toBe("48 × 80 in");
  });

  it("is null for a part that is not board", () => {
    expect(boardSizeOf("ZZ12345.001")).toBeNull();
    expect(boardSizeOf('ROLL ZZ KRAFT 42"')).toBeNull();
    expect(boardSizeOf(null)).toBeNull();
  });
});

describe("sizes on screen", () => {
  it("shows sixteenths as decimal inches", () => {
    expect(inches(128)).toBe('8"');
    expect(inches(8)).toBe('0.5"');
    expect(inches(1)).toBe('0.0625"');
    expect(inches(293)).toBe('18.3125"');
    expect(inches(0)).toBe('0"');
    expect(inches(null)).toBe("—");
    expect(inches(undefined)).toBe("—");
  });

  it("shows ranges and box sizes the same way", () => {
    expect(inchRange(560, 1512)).toBe('35–94.5"');
    expect(inchRange(null, 648)).toBe('to 40.5"');
    expect(inchRange(5, null)).toBe('from 0.3125"');
    expect(inchRange(null, null)).toBe("any");
    expect(size(293, 200, 168)).toBe("18.3125 × 12.5 × 10.5");
  });
});
