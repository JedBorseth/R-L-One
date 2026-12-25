import { describe, expect, it } from "vitest";
import { leftOutText, outstandingHomeValue } from "../src/components/purchasing/po-meta.tsx";

const line = (value: number | null, homeValue: number | null) => ({
  value,
  homeValue,
  quantity: 10,
  outstandingQty: 4,
});

describe("adding up purchase orders in the home currency", () => {
  it("takes the outstanding share of the home value", () => {
    expect(outstandingHomeValue(line(100, 135))).toBe(54);
    expect(outstandingHomeValue(line(100, null))).toBeNull();
  });

  it("says how many lines have no rate, but not that costs are hidden", () => {
    expect(leftOutText([line(100, 135), line(null, null)])).toBeNull();
    expect(leftOutText([line(100, null), line(5, 5)])).toBe("without 1 line with no exchange rate");
  });
});
