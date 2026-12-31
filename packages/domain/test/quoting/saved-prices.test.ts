import { describe, expect, it } from "vitest";
import {
  type CalcResult,
  emptyResult,
  movedPrices,
  priceBreaks,
  resultAsSaved,
} from "../../src/quoting/index.ts";

/** What a quote works out today: 1,000 at 1.576 and 2,000 at 1.4, costing 1 each. */
const today: CalcResult = {
  ...emptyResult(),
  columns: [
    { quantity: 1000, price: 1.576 },
    { quantity: 2000, price: 1.4 },
  ].map(({ quantity, price }) => ({
    key: String(quantity),
    label: String(quantity),
    qty: quantity,
    sqft: null,
    msf: null,
    costPerPc: 1,
    pricePerPc: price,
    total: price * quantity,
    marginPct: (1 - 1 / price) * 100,
    gpPct: 30,
    labourHrs: 1,
    values: {},
    orderSheets: [],
  })),
};

const saved = (quantity: number, unitPrice: number, priceOverride = false) => ({
  quantity,
  unitCost: 0.9,
  calcUnitPrice: unitPrice,
  unitPrice,
  priceOverride,
  total: unitPrice * quantity,
});

describe("a quote's saved prices", () => {
  it("names the prices today's costs would change, and only those", () => {
    expect(movedPrices([saved(1000, 1.478), saved(2000, 1.4)], today, {})).toEqual([
      { quantity: 1000, saved: 1.478, now: 1.576 },
    ]);
  });

  it("leaves a typed price alone, whatever the costs do", () => {
    expect(
      movedPrices([saved(1000, 1.25, true), saved(2000, 1.4)], today, { "1000": 1.25 }),
    ).toEqual([]);
  });

  it("shows each quantity at the price it was saved, listed and sent at", () => {
    const shown = resultAsSaved(today, [saved(1000, 1.478)]);
    expect(priceBreaks(shown, {}).map((b) => [b.quantity, b.unitPrice])).toEqual([
      [1000, 1.478],
      // Never saved: as worked out.
      [2000, 1.4],
    ]);
    expect(shown.columns[0]).toMatchObject({ costPerPc: 0.9, total: 1478 });
  });
});
