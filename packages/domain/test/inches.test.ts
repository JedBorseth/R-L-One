import { describe, expect, it } from "vitest";
import {
  fractionsToDecimals,
  inchesText,
  sizeAsked,
  sizedFinder,
  sizeSpellings,
  typedSize,
  wordsFinder,
} from "../src/Inches.ts";
import { dimsText, parseInches } from "../src/quoting/index.ts";

describe("sizeAsked", () => {
  it("reads a size however a customer writes it", () => {
    const box = { length: 12.5, width: 8, depth: 6 };
    for (const typed of [
      "12 1/2 x 8 x 6",
      "12.5 X 8 X 6 in",
      '12 1/2" x 8" x 6"',
      "12.5in x 8in x 6in",
      "L 12.5 x W 8 x D 6 inches",
      "12.5L x 8W x 6D",
      "12-1/2 × 8 × 6 in.",
    ]) {
      expect(sizeAsked(typed), typed).toEqual(box);
    }
    expect(sizeAsked("48 x 40")).toEqual({ length: 48, width: 40, depth: null });
  });

  it("leaves one it can't be sure of to be typed", () => {
    for (const typed of ["", "same as last time", "300 x 200 x 150", "300 x 200 mm", "1 ft x 8 in"])
      expect(sizeAsked(typed), typed).toBeNull();
  });
});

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

describe("sizedFinder", () => {
  it("finds a size with or without spaces and inch marks, and with x, X, × or *", () => {
    const written = [
      "ZZ RSC 14.75 × 11.375 × 50",
      'ZZ 14 3/4" x 11 3/8" x 50"',
      "ZZ 14.75X11.375X50",
    ];
    for (const typed of [
      "14.75x11.375x50",
      "14.75 X 11.375 X 50",
      '14 3/4" × 11 3/8"',
      "14.75*11.375",
    ]) {
      for (const text of written)
        expect(sizedFinder(typed)(text), `${typed} in ${text}`).toBe(true);
    }
    expect(sizedFinder("14.75x11.5")(written[0]!)).toBe(false);
    // A dot is a dot.
    expect(sizedFinder("1.5x3")("ZZ 125 x 3")).toBe(false);
  });

  it("finds other text as typed", () => {
    expect(sizedFinder("zz (5%)")("A ZZ (5%) board")).toBe(true);
    expect(sizedFinder("")("anything")).toBe(true);
  });
});

describe("wordsFinder", () => {
  it("finds the words in any order, a size among them", () => {
    const sheet = "ZZ0768X1536 48 × 96 ECT32 C";
    for (const typed of ["ECT 32 C 48x96", "48 x 96 ect32", '48" × 96" · ECT32', "c 48x96"]) {
      expect(wordsFinder(typed)(sheet), typed).toBe(true);
    }
    expect(wordsFinder("ECT32 48x90")(sheet)).toBe(false);
    expect(wordsFinder("ECT44 48x96")(sheet)).toBe(false);
  });
});

describe("typedSize", () => {
  it("reads a search that is nothing but a size, in sixteenths", () => {
    const box = { length: 192, width: 160, depth: 128 };
    for (const typed of ["12 x 10 x 8", "12x10x8", "12X10X8", '12" × 10" × 8"', "12 10 8"]) {
      expect(typedSize(typed), typed).toEqual(box);
    }
    expect(typedSize("14 3/4 x 11 3/8")).toEqual({ length: 236, width: 182, depth: null });
    for (const typed of ["12", "12 10", "ZZ 12 x 10 x 8", "ZZP12X4471", "1 2 3 4", "PO 12 x 10"]) {
      expect(typedSize(typed), typed).toBeNull();
    }
  });
});
