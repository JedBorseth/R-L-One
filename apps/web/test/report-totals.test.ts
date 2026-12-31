import { describe, expect, it } from "vitest";
import { sumKnown } from "../src/components/report/report";

describe("a report's total", () => {
  const cost = (row: { readonly cost: number | null }) => row.cost;

  it("adds up what is known, and is unknown, not 0, when nothing is", () => {
    expect(sumKnown([{ cost: 2 }, { cost: null }, { cost: 3 }], cost)).toBe(5);
    expect(sumKnown([{ cost: 0 }], cost)).toBe(0);
    expect(sumKnown([{ cost: null }], cost)).toBeNull();
  });
});
