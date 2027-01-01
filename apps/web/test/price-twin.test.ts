import { describe, expect, it } from "vitest";
import {
  formatCadIn,
  formatMoneyIn,
  formatTotals,
  linePrice,
  price,
  priceEach,
} from "../src/lib/format.ts";
import { cadTwin, convertedPrice, foreignTwin, twinRateText } from "../src/lib/price-twin.ts";

const usd = { currencyCode: "USD", exchangeRate: 1.25 };
const cad = { currencyCode: "CAD", exchangeRate: 1 };

describe("two linked price boxes", () => {
  it("has a second box only for another currency with a rate", () => {
    expect(cadTwin(cad)).toBeNull();
    expect(foreignTwin(cad)).toBeNull();
    expect(cadTwin({ currencyCode: "USD", exchangeRate: null })).toBeNull();
    expect(cadTwin(usd)).toEqual({ own: "USD", other: "CAD", per: 1.25 });
    expect(foreignTwin(usd)).toEqual({ own: "CAD", other: "USD", per: 0.8 });
  });

  it("states the same rate whichever currency the price is kept in", () => {
    expect(twinRateText(cadTwin(usd)!)).toBe("US$1 = C$1.25");
    expect(twinRateText(foreignTwin(usd)!)).toBe("US$1 = C$1.25");
  });

  it.each([
    ["4", 1.25, 4, "5.00"],
    ["1,000", 1.25, 2, "1250.00"],
    ["0.0123", 1.38, 4, "0.017"],
    [4, 1.25, 4, "5.00"],
    ["", 1.25, 4, ""],
    ["abc", 1.25, 4, ""],
    [undefined, 1.25, 4, ""],
  ])("turns %j at %d into %3$j", (value, per, decimals, text) => {
    expect(convertedPrice(value, per, decimals)).toBe(text);
  });

  it("shows every decimal a screen asks for", () => {
    expect(convertedPrice("1.7", 1, 3, 3)).toBe("1.700");
    expect(convertedPrice("1.7", 0.5, 3, 3)).toBe("0.850");
  });

  it("comes back to what was typed in the second box", () => {
    for (const typed of ["10.00", "0.35", "1.999", "123.45"]) {
      const kept = convertedPrice(typed, 1 / 1.3837, 4);
      expect(Number(convertedPrice(kept, 1.3837, 3))).toBeCloseTo(Number(typed), 3);
    }
  });
});

describe("a figure in both currencies", () => {
  it("shows Canadian dollars beside US ones, and alone when it is Canadian", () => {
    expect(formatMoneyIn(1234.5, usd)).toBe("$1,234.50 USD ($1,543.13 CAD)");
    expect(formatMoneyIn(1234.5, cad)).toBe("$1,234.50");
    expect(formatMoneyIn(4, { currencyCode: "USD", exchangeRate: null })).toBe("$4.00 USD");
    expect(formatCadIn(5, usd)).toBe("$5.00 ($4.00 USD)");
    expect(formatCadIn(5, cad)).toBe("$5.00");
    expect(formatMoneyIn(null, usd)).toBe("—");
  });

  it("shows a price's Canadian figure to 3 decimals at most, whatever the price has", () => {
    const at = { currencyCode: "USD", exchangeRate: 1.3201 };
    const inCad = (show: (v: number) => string, value = 6.2155) =>
      formatMoneyIn(value, at, show).match(/\((.*) CAD\)/)?.[1];
    expect(inCad((v) => linePrice(v, 1))).toBe("8.205");
    expect(inCad(price)).toBe("8.205");
    expect(inCad((v) => priceEach(v, 1000), 1.15691)).toBe("1.527");
    expect(inCad((v) => linePrice(v, 1), 1.5)).toBe("1.980");
    // The price itself keeps every decimal it is billed at.
    expect(formatMoneyIn(6.2155, at, (v) => linePrice(v, 1))).toMatch(/^6\.2155 USD/);
  });

  it("adds up each document at its own rate, and never guesses for one with none", () => {
    const row = { currencyCode: "USD", value: 100 };
    expect(
      formatTotals([
        { ...row, exchangeRate: 1.25 },
        { ...row, exchangeRate: 1.4 },
      ]),
    ).toBe("$200.00 USD ($265.00 CAD)");
    expect(
      formatTotals([
        { ...cad, value: 50 },
        { ...row, exchangeRate: 1.25 },
        { ...row, exchangeRate: null },
      ]),
    ).toBe("$50.00 + $200.00 USD");
  });
});
