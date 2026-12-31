import { describe, expect, it } from "vitest";
import { chargedTaxes, type TaxedLine, taxOnTotal } from "../src/index.ts";

const GST = { name: "GST", ratePct: 5 };
const PST = { name: "PST", ratePct: 7 };
const line = (goods: number, more: Partial<TaxedLine> = {}): TaxedLine => ({
  taxCode: "G",
  ratePct: 5,
  taxes: [GST],
  goods,
  ...more,
});
const both = (goods: number, more: Partial<TaxedLine> = {}) =>
  line(goods, { taxCode: "GP", ratePct: 12, taxes: [GST, PST], ...more });
const total = (taxes: ReadonlyArray<number>) => taxes.reduce((a, b) => a + b, 0);

describe("taxOnTotal", () => {
  it("charges the rate on the total, not on each line rounded", () => {
    // Three lines of 10.30: 0.515 each rounds up to 1.56, and 5% of 30.90 is 1.545, so 1.55.
    expect(taxOnTotal([line(1030), line(1030), line(1030)])).toEqual([51, 52, 52]);
  });

  it("works each tax of a combined code out by itself", () => {
    // 5% of 1.10 is 0.055 and 7% is 0.077: 0.06 and 0.08, where 12% at once is 0.13.
    expect(taxOnTotal([both(110)])).toEqual([14]);
  });

  it("charges a tax that two codes share once, on what both charge it on", () => {
    // GST on 1.10 twice is 0.06 and 0.06; on 2.20 it is 0.11.
    expect(total(taxOnTotal([line(110), both(110)]))).toBe(11 + 8);
  });

  it("gives the odd cent of a shared tax to a code that can take it", () => {
    // GST on 10,390.51 is 519.53, on 780.78 is 39.04: 558.57, and on both together 558.56. The
    // line of a cent has no tax to give one up.
    const taxes = taxOnTotal([
      line(78078, { taxCode: "GPS", ratePct: 11, taxes: [GST, { name: "PST", ratePct: 6 }] }),
      line(1),
      both(1_039_050),
    ]);
    expect(total(taxes)).toBe(55_856 + 4685 + 72_734);
  });

  it("leaves no more on one line than rounding every line of each tax could", () => {
    // Four codes of GST and PST. PST on 450.64 is 31.54, and code by code 31.56: both cents come
    // off the largest line, 2.08 cents under its own 12%.
    const goods = [24_209, 2608, 5596, 12_651];
    const taxes = taxOnTotal(goods.map((g, i) => both(g, { taxCode: `GP${i}` })));
    expect(taxes).toEqual([2903, 313, 672, 1519]);
    expect(total(taxes)).toBe(2253 + 3154);
  });

  it("leaves a settled tax alone and never goes past the most a line can take", () => {
    expect(taxOnTotal([line(1030, { fixedTax: 52 }), line(1030), line(1030)])).toEqual([
      52, 51, 52,
    ]);
    expect(taxOnTotal([line(1000, { mostTax: 40 })])).toEqual([40]);
  });

  it("takes a deposit's tax off as the deposit charged it", () => {
    expect(taxOnTotal([line(10_000), line(-5000, { fixedTax: -250 })])).toEqual([500, -250]);
  });
});

describe("chargedTaxes", () => {
  const code = { name: "GST 5% + PST 7%", attributes: { ratePct: 12, components: [GST, PST] } };

  it("is a combined code's parts at its own rate, else the code as one tax", () => {
    expect(chargedTaxes(code, 12)).toEqual([GST, PST]);
    // A line charged at an older rate has no parts to go by.
    expect(chargedTaxes(code, 11)).toEqual([{ name: "GST 5% + PST 7%", ratePct: 11 }]);
  });
});
