import { describe, expect, it } from "vitest";
import { keptPriceEach, shownPriceEach } from "../src/Spec.ts";

describe("a price list's price in a form", () => {
  // $87.65 per 1,000; $1,000.00 for a lot of 7,500; a price each.
  const kept = [0.08765, 0.13333333, 1.85];

  it("reads to 5 decimals", () => {
    expect(kept.map(shownPriceEach)).toEqual([0.08765, 0.13333, 1.85]);
  });

  it("is saved as it was unless it was typed over", () => {
    expect(kept.map((price) => keptPriceEach(shownPriceEach(price), kept))).toEqual(kept);
    expect(keptPriceEach(0.1334, kept)).toBe(0.1334);
    expect(keptPriceEach(0, kept)).toBe(0);
  });
});
