import { describe, expect, it } from "vitest";
import {
  fractionsToDecimals,
  inchesText,
  sizeSearchSpellings,
  sizeSearchText,
  sizeSpellings,
} from "../src/Inches.ts";
import { dimsText, parseInches } from "../src/quoting/index.ts";

describe("inchesText", () => {
  it("writes inches in decimals, without trailing zeros", () => {
    expect(inchesText(8)).toBe("8");
    expect(inchesText(40)).toBe("40");
    expect(inchesText(0.5)).toBe("0.5");
    expect(inchesText(14.25)).toBe("14.25");
    expect(inchesText(1 / 16)).toBe("0.0625");
    expect(inchesText(18 + 5 / 16)).toBe("18.3125");
    expect(inchesText(0)).toBe("0");
    expect(inchesText(-1.5)).toBe("-1.5");
  });

  it("rounds to the nearest sixteenth, as sizes are kept", () => {
    expect(inchesText(43 + 15 / 32)).toBe("43.5");
    expect(inchesText(12.3)).toBe("12.3125");
    expect(inchesText(11.99999)).toBe("12");
    expect(inchesText(-0.01)).toBe("0");
  });

  it("reads a missing size as 0", () => {
    expect(inchesText(Number.NaN)).toBe("0");
  });

  it("shows a typed fraction as a decimal", () => {
    for (const typed of ["18 5/16", "18-5/16", '18 5/16"', "18.3125"]) {
      expect(inchesText(parseInches(typed)), typed).toBe("18.3125");
    }
    expect(inchesText(parseInches("5/8"))).toBe("0.625");
    for (let s = 1; s < 32; s++) {
      expect(parseInches(`${s}/16`), `${s}/16`).toBe(s / 16);
      expect(parseInches(`2 ${s}/16`), `2 ${s}/16`).toBe(2 + s / 16);
    }
    expect(dimsText(12.25, 10, 8.0625)).toBe("12.25 × 10 × 8.0625");
  });

  it("reads back as the same size, every sixteenth", () => {
    for (let s = 0; s <= 64; s++) {
      const text = inchesText(s / 16);
      expect(text).toMatch(/^\d+(\.\d{1,4})?$/);
      expect(parseInches(text) * 16).toBe(s);
    }
  });
});

describe("sizeSpellings", () => {
  it("writes a size every way it may be stored, however it was typed", () => {
    const all = ["21.375x38x2", "21 3/8x38x2", "21-3/8x38x2"];
    for (const typed of all) {
      expect([...sizeSpellings(typed)].sort(), typed).toEqual([...all].sort());
    }
    expect(sizeSpellings("5/8")).toEqual(["5/8", "0.625"]);
    expect(sizeSpellings("48x80.50")).toEqual(["48x80.50", "48x80.5", "48x80 1/2", "48x80-1/2"]);
  });

  it("leaves other numbers alone", () => {
    for (const text of ["48x80", "200247.001", "12.3", "2026/12/16", "16/4", "PO 4471", "1.2.5"]) {
      expect(sizeSpellings(text), text).toEqual([text]);
    }
    expect(fractionsToDecimals("12/3/4")).toBe("12/3/4");
  });
});

describe("searching for a size", () => {
  it("finds it however the sides are joined, on either side", () => {
    const written = ["48 × 96 in", "ZZ 48x96 pad", "48 X 96", '48" x 96"', "Sheet 48 x 96"];
    for (const typed of ["48 x 96", "48x96", "48 X 96", "48×96", " 48  x  96", "48 x 9", "48 x"]) {
      for (const text of written) {
        expect(sizeSearchText(text), `${typed} in ${text}`).toContain(sizeSearchText(typed.trim()));
      }
    }
    expect(sizeSearchText("48 1/2 X 96")).toBe("48.5x96");
    expect(sizeSearchText("ZZ Box Co")).toBe("zz box co");
    expect(sizeSearchText("12 x 10 x 8")).toBe("12x10x8");
  });

  it("spells it every way for SQL, and other text one way", () => {
    expect([...sizeSearchSpellings("48 X 96")].sort()).toEqual(
      ["48 X 96", "48x96", "48 x 96", "48×96", "48 × 96"].sort(),
    );
    expect(sizeSearchSpellings("ZZ box 12")).toEqual(["ZZ box 12"]);
  });
});
