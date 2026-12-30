import { describe, expect, it } from "vitest";
import {
  applyMinimumPerBreak,
  breakForQuantity,
  type CalcColumn,
  type CalcResult,
  emptyResult,
  priceBreaks,
  quotedPriceFor,
  quotingSettings,
  round,
  sentPriceOverrides,
  unpricedBoardMessage,
} from "../../src/quoting/index.ts";

describe("quotingSettings", () => {
  it("keeps terms somebody cleared blank, and gives the default ones when none were saved", () => {
    expect(quotingSettings({ terms: "", overheadPct: 5 }).terms).toBe("");
    expect(quotingSettings({ overheadPct: 5 }).terms).toMatch(/^Prices are in Canadian dollars/);
  });
});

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
  gpPct: 44.5,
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
  it("rounds unit prices to 3 dp, over $10 too, and totals from them", () => {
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
      calcUnitPrice: 12.346,
      unitPrice: 12.346,
      priceOverride: false,
      total: 1234.6,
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
      unitPrice: 15.678,
      priceOverride: true,
      total: 1567.8,
    });
  });

  it("rounds half up, the same on either side of $10", () => {
    const breaks = priceBreaks(
      resultOf(
        col({ key: "a", qty: 1000, pricePerPc: 0.4565 }),
        col({ key: "b", qty: 1000, pricePerPc: 9.9996 }),
        col({ key: "c", qty: 1000, pricePerPc: 10.0045 }),
      ),
      {},
    );
    expect(breaks.map((b) => b.unitPrice)).toEqual([0.457, 10, 10.005]);
    expect(breaks.map((b) => b.total)).toEqual([457, 10000, 10005]);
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
    // A typed $0 is never a price: the calculated one stands.
    expect(priceBreaks(res, { "500": 0 })[0]).toMatchObject({
      unitPrice: 2,
      priceOverride: false,
      total: 1000,
    });
  });
});

describe("round", () => {
  // Against Postgres itself, on random prices: apps/server/test/money-rounding.test.ts.
  it("rounds a half away from zero, whatever the size of the number", () => {
    expect(round(25 * 1.005, 2)).toBe(25.13);
    expect(round(525 * 0.031, 2)).toBe(16.28);
    expect(round(24 * 1.005, 2)).toBe(24.12);
    expect(round(1234567.4949999, 2)).toBe(1234567.49);
    expect(round(-1.005, 2)).toBe(-1.01);
    expect(round(-25 * 1.005, 2)).toBe(-25.13);
    expect(round(-0.001, 2)).toBe(0);
  });
});

describe("sentPriceOverrides", () => {
  const priced = (...columns: ReadonlyArray<CalcColumn>) =>
    applyMinimumPerBreak(resultOf(...columns), 2000);
  const small = col({ key: "q300", qty: 300, pricePerPc: 2, total: 600 });
  const mid = col({ key: "q700", qty: 700, pricePerPc: 2, total: 1400 });
  const big = col({ key: "q5000", qty: 5000, pricePerPc: 2.0014, total: 10007 });
  const offer = (result: CalcResult, overrides: Record<string, number>) =>
    priceBreaks(result, overrides).map((b) => [b.unitPrice, b.total]);

  it("keeps the price and total of a break sent at a minimum, whatever it costs now", () => {
    const sent = priceBreaks(priced(small, mid, big), {});
    const kept = sentPriceOverrides(sent);
    const asSent = [
      [6.6667, 2000],
      [2.8571, 2000],
      [2.001, 10005],
    ];
    expect(sent.map((b) => [b.unitPrice, b.total])).toEqual(asSent);
    expect(offer(priced(small, mid, big), kept)).toEqual(asSent);
    // Dearer since: no break needs the minimum any more.
    const dearer = resultOf(...[small, mid, big].map((c) => ({ ...c, pricePerPc: 9 })));
    expect(offer(dearer, kept)).toEqual(asSent);
    expect(priceBreaks(dearer, kept)[0]).toMatchObject({
      priceOverride: true,
      calcUnitPrice: 9,
      // 2,000.00 against 300 at $1.50.
      marginPct: 77.5,
    });
  });

  it("keeps a 4 decimal price whose total in cents does not divide back to it", () => {
    const few = resultOf(col({ key: "q30", qty: 30, pricePerPc: 9, total: 270 }));
    const kept = sentPriceOverrides([{ quantity: 30, unitPrice: 12.3412, total: 370.24 }]);
    expect(offer(few, kept)).toEqual([[12.3412, 370.24]]);
    expect(offer(few, { ...kept, "30": 12.5 })).toEqual([[12.5, 375]]);
  });

  it("gives way to a price typed on the requote", () => {
    const kept = sentPriceOverrides(priceBreaks(priced(small), {}));
    expect(offer(priced(small), { ...kept, "300": 7.1239 })).toEqual([[7.124, 2137.2]]);
  });
});

describe("quotedPriceFor", () => {
  const breaks = [{ quantity: 1000 }, { quantity: 2500 }];
  it("prices a quoted quantity, and only offers the break below any other", () => {
    expect(quotedPriceFor(breaks, 2500)).toEqual({ exact: breaks[1], below: undefined });
    expect(quotedPriceFor(breaks, 2400)).toEqual({ exact: undefined, below: breaks[0] });
    expect(quotedPriceFor(breaks, 900)).toEqual({ exact: undefined, below: undefined });
  });
});

describe("breakForQuantity", () => {
  const breaks = [{ quantity: 1000 }, { quantity: 5000 }, { quantity: 2500 }];
  it("takes the largest break at or below the quantity", () => {
    expect(breakForQuantity(breaks, 1000)?.quantity).toBe(1000);
    expect(breakForQuantity(breaks, 4999)?.quantity).toBe(2500);
    expect(breakForQuantity(breaks, 5000)?.quantity).toBe(5000);
    expect(breakForQuantity(breaks, 80000)?.quantity).toBe(5000);
  });
  it("has no price for an order smaller than every break", () => {
    expect(breakForQuantity(breaks, 500)).toBeUndefined();
    expect(breakForQuantity([], 500)).toBeUndefined();
  });
});

describe("unpricedBoardMessage", () => {
  it("names the unpriced breaks, and only those asked about", () => {
    const res = resultOf(
      col({ key: "q500", qty: 500, unpriced: "No ZZ book sells it" }),
      col({ key: "q1000", qty: 1000 }),
    );
    expect(unpricedBoardMessage(res)).toBe(
      "The board has no price at 500 (No ZZ book sells it): the cost leaves the board out. Type a $/MSF for the board, or pick one a price book sells.",
    );
    expect(unpricedBoardMessage(res, [1000])).toBeNull();
    expect(unpricedBoardMessage(resultOf(col({})))).toBeNull();
  });
  it("reads stored results tolerantly", () => {
    expect(unpricedBoardMessage(null)).toBeNull();
    expect(unpricedBoardMessage({ columns: "junk" })).toBeNull();
    expect(unpricedBoardMessage({ columns: [{ qty: 10, unpriced: "x" }] })).toContain("at 10 (x)");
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

  it("counts what the break is billed, at its rounded price", () => {
    // 0.095486 × 10,500 is $1,002.60, but the break bills $0.095 each: $997.50.
    const res = applyMinimumPerBreak(
      resultOf(col({ qty: 10500, pricePerPc: 0.095486, total: 0.095486 * 10500 })),
      1000,
    );
    expect(priceBreaks(res, {})[0]).toMatchObject({ unitPrice: 0.0952, total: 1000 });
    // A higher minimum the engine charged stays.
    const engine = resultOf(
      col({ qty: 3000, pricePerPc: 0.3334, total: 1000.1, values: { minApplied: 1 } }),
    );
    expect(applyMinimumPerBreak(engine, 1000)).toBe(engine);
  });

  it("a typed price still wins over the minimum", () => {
    const res = applyMinimumPerBreak(resultOf(small), 150);
    expect(priceBreaks(res, { "50": 1 })[0]).toMatchObject({ unitPrice: 1, total: 50 });
  });
});
