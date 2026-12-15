import { describe, expect, it } from "vitest";
import {
  applyMinimumPerBreak,
  type CalcColumn,
  type CalcResult,
  emptyResult,
  priceBreaks,
} from "../../src/quoting/index.ts";

const col = (over: Partial<CalcColumn>): CalcColumn => ({
  key: "q500",
  label: "500",
  qty: 500,
  sqft: null,
  msf: null,
  costPerPc: 1.5,
  pricePerPc: 2.70146,
  total: 2.70146 * 500,
  marginPct: 44.47,
  labourHrs: 1.25,
  values: {},
  orderSheets: [],
  ...over,
});

const resultOf = (...columns: ReadonlyArray<CalcColumn>): CalcResult => ({
  ...emptyResult(),
  columns,
});

describe("priceBreaks", () => {
  it("rounds unit prices as rl-erp does (3 dp under $10, cents at $10+) and totals from them", () => {
    const breaks = priceBreaks(
      resultOf(
        col({ key: "q500", qty: 500, pricePerPc: 2.70146, total: 2.70146 * 500 }),
        col({ key: "q100", qty: 100, costPerPc: 6, pricePerPc: 12.3456, total: 12.3456 * 100 }),
      ),
      {},
    );
    expect(breaks[0]).toMatchObject({
      quantity: 500,
      calcUnitPrice: 2.701,
      unitPrice: 2.701,
      priceOverride: false,
      total: 1350.5,
    });
    expect(breaks[1]).toMatchObject({
      quantity: 100,
      calcUnitPrice: 12.35,
      unitPrice: 12.35,
      priceOverride: false,
      total: 1235,
    });
  });

  it("computes override totals directly from unitPrice * qty, even when calculated price is $0", () => {
    const breaks = priceBreaks(
      resultOf(
        col({ key: "q500", qty: 500, costPerPc: 0, pricePerPc: 0, total: 0 }),
        col({ key: "q100", qty: 100, costPerPc: 5, pricePerPc: 10, total: 1000 }),
      ),
      { "500": 1.23456, "100": 15.678 },
    );
    expect(breaks[0]).toMatchObject({
      unitPrice: 1.235,
      priceOverride: true,
      total: 617.5,
    });
    expect(breaks[1]).toMatchObject({
      unitPrice: 15.68,
      priceOverride: true,
      total: 1568,
    });
  });

  it("rounds half up at the boundary and switches to cents at exactly $10", () => {
    const breaks = priceBreaks(
      resultOf(
        col({ key: "a", qty: 1000, pricePerPc: 0.4565 }),
        col({ key: "b", qty: 1000, pricePerPc: 9.9996 }),
        col({ key: "c", qty: 1000, pricePerPc: 10.005 }),
      ),
      {},
    );
    expect(breaks.map((b) => b.unitPrice)).toEqual([0.457, 10, 10.01]);
    expect(breaks.map((b) => b.total)).toEqual([457, 10000, 10010]);
  });

  it("prices delivered as unit price + freight per piece, rounded as a unit price", () => {
    const breaks = priceBreaks(
      resultOf(
        col({ key: "a", qty: 1000, pricePerPc: 0.8123, values: { freightPc: 0.04567 } }),
        col({ key: "b", qty: 2000, pricePerPc: 0.75, values: { freightPc: 0 } }),
      ),
      { "1000": 0.9 },
    );
    // A typed price still gets its freight: 0.9 + 0.04567 = 0.94567 → 0.946.
    expect(breaks.map((b) => b.deliveredUnitPrice)).toEqual([0.946, null]);
  });

  it("preserves exact minimum order total when custom minApplied is set without an override", () => {
    const res = resultOf(
      col({
        key: "q300",
        qty: 300,
        costPerPc: 0.1,
        pricePerPc: 0.3333,
        total: 100,
        values: { minApplied: 1 },
      }),
    );
    expect(priceBreaks(res, {})[0]).toMatchObject({
      unitPrice: 0.3333,
      total: 100,
      marginPct: 70,
    });
    // An explicit override replaces the minimum order total.
    expect(priceBreaks(res, { "300": 0.5 })[0]).toMatchObject({
      unitPrice: 0.5,
      priceOverride: true,
      total: 150,
    });
  });

  it("ignores non-finite or negative overrides", () => {
    const res = resultOf(col({ key: "q500", qty: 500, pricePerPc: 2, total: 1000 }));
    expect(priceBreaks(res, { "500": Number.NaN })[0]).toMatchObject({
      unitPrice: 2,
      priceOverride: false,
      total: 1000,
    });
    expect(priceBreaks(res, { "500": -5 })[0]).toMatchObject({
      unitPrice: 2,
      priceOverride: false,
      total: 1000,
    });
  });
});

describe("applyMinimumPerBreak", () => {
  const small = col({ key: "q50", label: "50", qty: 50, pricePerPc: 2, total: 100 });
  const big = col({ key: "q500", label: "500", qty: 500, pricePerPc: 2, total: 1000 });

  it("leaves the result alone with no minimum or when every break clears it", () => {
    const res = resultOf(small, big);
    expect(applyMinimumPerBreak(res, 0)).toBe(res);
    expect(applyMinimumPerBreak(res, 100)).toBe(res);
  });

  it("bills a break under the minimum at the minimum, with a warning and a row", () => {
    const res = applyMinimumPerBreak(resultOf(small, big), 150);
    expect(res.columns[0]).toMatchObject({ total: 150, pricePerPc: 3 });
    expect(res.columns[0]?.values.minApplied).toBe(1);
    expect(res.columns[1]).toBe(big);
    expect(res.warnings).toEqual(["Minimum order value ($150.00) applies at 50."]);
    expect(res.rows.at(-1)?.key).toBe("minBreakValue");
    // The quoted break keeps the exact minimum total, and its margin follows it.
    expect(priceBreaks(res, {})[0]).toMatchObject({ unitPrice: 3, total: 150, marginPct: 50 });
  });

  it("a typed price still wins over the minimum", () => {
    const res = applyMinimumPerBreak(resultOf(small), 150);
    expect(priceBreaks(res, { "50": 1 })[0]).toMatchObject({ unitPrice: 1, total: 50 });
  });
});
