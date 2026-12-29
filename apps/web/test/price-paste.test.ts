import type { PriceBookBody } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import { parseGrid, parsePrice } from "../src/components/quotes/price-books/draft.ts";
import { readNumber } from "../src/lib/format.ts";

describe("readNumber", () => {
  it("reads commas between thousands only, and never guesses", () => {
    expect(readNumber("1,250.50")).toBe(1250.5);
    expect(readNumber("$ 3.5")).toBe(3.5);
    expect(readNumber(".5")).toBe(0.5);
    // A decimal comma, a thousand typed wrong, a word, nothing.
    for (const text of ["1,5", "12,50", "1,2500", "abc", ""]) expect(readNumber(text)).toBeNull();
  });
});

describe("a pasted price grid", () => {
  const body: PriceBookBody = {
    notes: "",
    tiers: [
      { key: "t1", label: "Under 10", minMsf: 0 },
      { key: "t2", label: "10 up", minMsf: 10 },
    ],
    grades: [
      {
        id: "g1",
        key: "ECT32",
        label: "32 ECT",
        wall: "SW",
        flutes: ["C"],
        liner: "kraft",
        top: "35",
        mediums: 1,
        prices: [100, 90],
      },
    ],
    adders: [],
    surcharges: [],
    sizeAdders: [],
    setup: [],
  };

  it("refuses a minus price and one it can't read, naming the grade and the tier", () => {
    expect(parsePrice("12,50")).toBeNaN();
    const pasted = parseGrid("32 ECT\t-100.00\t12,50", "ZZ list", body);
    expect(pasted.refused).toHaveLength(2);
    expect(pasted.refused[0]).toContain("32 ECT, Under 10");
    expect(pasted.refused[1]).toContain("32 ECT, 10 up");
  });

  it("takes dollars, thousands commas and a price on request", () => {
    const pasted = parseGrid("32 ECT\t$1,100.00\tPOR", "ZZ list", body);
    expect(pasted.refused).toEqual([]);
    expect(pasted.rows[0]).toMatchObject({ gi: 0, prices: [1100] });
  });
});
