import { describe, expect, it } from "vitest";
import {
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
  it("computes totals from the rounded printed unit price (4 dp under $10, 2 dp at $10+)", () => {
    const breaks = priceBreaks(
      resultOf(
        col({ key: "q500", qty: 500, pricePerPc: 2.70146, total: 2.70146 * 500 }),
        col({ key: "q100", qty: 100, costPerPc: 6, pricePerPc: 12.3456, total: 12.3456 * 100 }),
      ),
      {},
    );
    expect(breaks[0]).toMatchObject({
      quantity: 500,
      calcUnitPrice: 2.7015,
      unitPrice: 2.7015,
      priceOverride: false,
      total: 1350.75,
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
      unitPrice: 1.2346,
      priceOverride: true,
      total: 617.3,
    });
    expect(breaks[1]).toMatchObject({
      unitPrice: 15.68,
      priceOverride: true,
      total: 1568,
    });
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
