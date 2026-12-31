import { describe, expect, it } from "vitest";
import { otherUnitPrice, soldOtherPrice, storedOtherPrice } from "../../src/quoting/index.ts";

/** One break of 1,000: its price each, what the second adds, and whether a minimum set it. */
const stored = (pricePerPc: number, add: number, minApplied = 0) => ({
  columns: [
    { qty: 1000, pricePerPc, values: { minApplied } },
    { qty: 9000, pricePerPc: 1, values: {} },
  ],
  otherPrice: { label: "Assembled", ownLabel: "Flat", addByQty: { "1000": add } },
});

describe("a quote's stored second price", () => {
  it("is each price rounded as it is sold, however it was stored", () => {
    // 0.3104 and 0.4448 are sold at 0.310 and 0.445; 0.310 + 0.1344 would come to 0.444.
    const other = storedOtherPrice(stored(0.3104, 0.1344))!;
    expect(otherUnitPrice(other, 1000, 0.31)).toBe(0.445);
    // Read again (a stored result already worked out), it is the same.
    expect(storedOtherPrice({ ...stored(0.3104, 0), otherPrice: other })).toEqual(other);
  });

  it("keeps a minimum's own price as it is, and gives no price it was not given", () => {
    const other = storedOtherPrice(stored(0.2502, 0.1001, 1))!;
    expect(otherUnitPrice(other, 1000, 0.2502)).toBe(0.35);
    expect(otherUnitPrice(other, 9000, 1)).toBeNull();
  });

  it("is given as stored when the columns are not there", () => {
    const { otherPrice } = stored(0.3104, 0.1344);
    expect(storedOtherPrice({ otherPrice })).toEqual(otherPrice);
    expect(storedOtherPrice({ columns: [] })).toBeNull();
    expect(soldOtherPrice(otherPrice, [])).toEqual(otherPrice);
  });
});
