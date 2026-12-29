import { describe, expect, it } from "vitest";
import { keptPriceEach, shownPriceEach } from "../src/Spec.ts";

describe("a price list's price in a form", () => {
  // $87.65 per 1,000; $1,000.00 for a lot of 7,500; a price each.
  const kept = [0.08765, 0.13333333, 1.85];

  it("reads to 3 decimals each, and to 5 for an item priced per 1,000 or a lot", () => {
    expect(kept.map((price) => shownPriceEach(price, 1))).toEqual([0.088, 0.133, 1.85]);
    expect(kept.map((price) => shownPriceEach(price, 1000))).toEqual([0.08765, 0.13333, 1.85]);
  });

  it("is saved as it was unless it was typed over", () => {
    for (const per of [1, 1000, 0]) {
      expect(kept.map((price) => keptPriceEach(shownPriceEach(price, per), kept, per))).toEqual(
        kept,
      );
      expect(keptPriceEach(0, kept, per)).toBe(0);
    }
    expect(keptPriceEach(0.1334, kept, 1000)).toBe(0.1334);
    expect(keptPriceEach(0.1344, kept, 1)).toBe(0.134);
  });
});
