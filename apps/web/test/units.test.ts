import { isSizeSearched, sizeSearch } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import { inches, inchRange, size } from "../src/lib/format.ts";
import {
  boardSizeOf,
  describePart,
  purchaseLineGrade,
  purchaseLineText,
} from "../src/lib/units.ts";

describe("board sheet sizes", () => {
  it("reads sixteenths from older board part numbers and inches from new ones", () => {
    expect(boardSizeOf("ZZ 23 B-0628x1256")).toBe("39.25 × 78.5 in");
    expect(boardSizeOf("ZZ 23 B-48x80")).toBe("48 × 80 in");
    expect(boardSizeOf("ZZ 23 B-39.25x78.5")).toBe("39.25 × 78.5 in");
    expect(boardSizeOf("ZZ 32 B W-48.0000 x80.0000")).toBe("48 × 80 in");
  });

  it("is null for a part that is not board", () => {
    expect(boardSizeOf("ZZ12345.001")).toBeNull();
    expect(boardSizeOf(null)).toBeNull();
  });
});

describe("sizes on screen", () => {
  it("shows sixteenths as decimal inches", () => {
    expect(inches(128)).toBe('8"');
    expect(inches(0)).toBe('0"');
    expect(inches(null)).toBe("—");
  });

  it("shows ranges and box sizes the same way", () => {
    expect(inchRange(560, 1512)).toBe('35–94.5"');
    expect(inchRange(null, 648)).toBe('to 40.5"');
    expect(inchRange(5, null)).toBe('from 0.3125"');
    expect(inchRange(null, null)).toBe("any");
    expect(size(293, 200, 168)).toBe("18.3125 × 12.5 × 10.5");
  });
});

describe("naming and finding board", () => {
  it("says a PO line's size once, however its description spaces it", () => {
    const partNo = "ZZ 48 BC-68x175.375";
    for (const description of ["", partNo, "ZZ 48 BC-68 x 175.375", "zz 48  bc-1088x2806"]) {
      expect(purchaseLineText({ partNo, description })).toBe("ZZ 48 BC · 68 × 175.375 in");
      expect(purchaseLineGrade({ partNo, description })).toBe("ZZ 48 BC");
    }
    // Another size, or words of its own, is said as it was written.
    for (const description of ["ZZ 48 BC-68 x 175", "ZZ board for the blue job"]) {
      expect(purchaseLineText({ partNo, description })).toBe(description);
    }
  });

  it("names board by its grade and size in inches, whatever its part number", () => {
    const sheet = { deckle16ths: 768, chop16ths: 1536 };
    expect(describePart({ partNo: "ZZ 32 C-0768x1536" })).toBe("ZZ 32 C · 48 × 96 in");
    expect(describePart({ partNo: "ZZBOARD1", grade: "ZZ 32 C", ...sheet })).toBe(
      "ZZ 32 C · 48 × 96 in",
    );
    // Trim says so, with its whole grade: its part number cuts a long one short.
    expect(
      describePart({ partNo: "TRIM ZZ 32 C Wh-48x96", grade: "ZZ 32 C White", ...sheet }),
    ).toBe("TRIM ZZ 32 C White · 48 × 96 in");
    expect(describePart({ partNo: "ZZ12345.001", grade: null })).toBe("ZZ12345.001");
  });

  it("finds a sheet by its size however it is typed, width first", () => {
    const finds = (search: string, width: number, length: number) => {
      const size = sizeSearch(search);
      return size && isSizeSearched(size, { deckle16ths: width * 16, chop16ths: length * 16 });
    };
    for (const typed of [
      "48 x 96",
      "48x96",
      "48 × 96",
      '48" x 96"',
      "0768x1536",
      "48 x 9",
      "48 x",
    ]) {
      expect(finds(typed, 48, 96), typed).toBe(true);
    }
    expect(finds("48 1/2 x 96", 48.5, 96)).toBe(true);
    expect(finds("8 x 96", 48, 96)).toBe(false);
    expect(finds("96 x 48", 48, 96)).toBe(false);
    expect(finds("ZZ 32 C", 48, 96)).toBeNull();
    expect(sizeSearch("ZZ 32 C 48 x 96 in")?.rest).toBe("ZZ 32 C");
    // Digits either side of an X inside a grade are the grade's, not a 4 x 7 sheet.
    for (const grade of ["ZZB4X7K", "ZZBC9X", "ZZB12.5X3"]) {
      expect(sizeSearch(`${grade} 48 x 96`)).toEqual({
        width16ths: 768,
        length: "96",
        rest: grade,
      });
    }
  });
});
