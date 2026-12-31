import { describe, expect, it } from "vitest";
import {
  type CalcColumn,
  type CautionBreak,
  emptyResult,
  priceBreaks,
  priceCautions,
  priceMarksAt,
  withBracketPrices,
  withPriceKept,
  withPriceMoved,
  withTypedPrice,
  withWorkedPrices,
} from "../../src/quoting/index.ts";

const col = (qty: number, pricePerPc: number, key = `q${qty}`): CalcColumn => ({
  key,
  label: key,
  qty,
  sqft: null,
  msf: null,
  costPerPc: pricePerPc / 2,
  pricePerPc,
  total: pricePerPc * qty,
  marginPct: 50,
  gpPct: 50,
  labourHrs: 1,
  values: {},
  orderSheets: [],
});
const cautions = (columns: ReadonlyArray<CalcColumn>, overrides: Record<string, number>) =>
  priceCautions(priceBreaks({ ...emptyResult(), columns }, overrides), overrides);

describe("typed prices", () => {
  it("says which prices are lower than the version the customer has, and by how much", () => {
    const breaks = priceBreaks({ ...emptyResult(), columns: [col(500, 2), col(1000, 1.8)] }, {});
    const earlier = {
      reference: "ZZ1001",
      prices: [
        { quantity: 500, unitPrice: 2.5 },
        { quantity: 1000, unitPrice: 1.8 },
      ],
    };
    const [lower, ...rest] = priceCautions(breaks, {}, earlier);
    expect(rest).toEqual([]);
    expect(lower).toMatchObject({ kind: "lower", quantities: [500] });
    expect(lower!.message).toContain("ZZ1001");
    expect(lower!.message).toContain("20% less");
  });

  it("a typed price is old once the job works out at another, until it is kept or taken back", () => {
    const typed = withTypedPrice({}, col(1000, 2.1), 2.4);
    expect(cautions([col(1000, 2.1)], typed)).toEqual([]);
    const bigger = col(1000, 2.532);
    const [old] = cautions([bigger], typed);
    expect(old).toMatchObject({ kind: "stale", quantities: [1000] });
    expect(old?.message).toContain("1,000 at $2.400, now works out at $2.532");
    expect(cautions([bigger], withPriceKept(typed, bigger))).toEqual([]);
    expect(withTypedPrice(typed, bigger, null)).toEqual({});
  });

  it("a price goes with its quantity and says which it was typed for", () => {
    const start = withTypedPrice({}, col(1000, 2.1), 2.4);
    const marks = priceMarksAt(start, 1000);
    const moved = withPriceMoved({}, marks, 1000, 2500);
    expect(moved).toEqual({ "2500": 2.4, "worked:2500": 2.1, "for:2500": 1000 });
    // The same price would be worked out here, and it is still one typed for another quantity.
    expect(cautions([col(2500, 2.1)], moved)[0]?.message).toContain("(typed for 1,000)");
    // Moved twice it is still the first quantity's, and back there it is as it was typed.
    const again = withPriceMoved({}, priceMarksAt(moved, 2500), 2500, 3000);
    expect(again["for:3000"]).toBe(1000);
    expect(withPriceMoved({}, priceMarksAt(again, 3000), 3000, 1000)).toEqual(start);
  });

  it("a sq ft bracket keeps its typed price as its quantity moves, through a size half typed", () => {
    const start = withTypedPrice({}, col(1300, 2, "s20000"), 2.4);
    const at = (qty: number) => [col(qty, 2, "s20000")];
    expect(withBracketPrices(start, at(1300), at(900))).toMatchObject({
      "900": 2.4,
      "for:900": 1300,
    });
    const blank = withBracketPrices(start, at(1300), at(0));
    expect(blank["1300"]).toBeUndefined();
    expect(withBracketPrices(blank, at(0), at(900))).toMatchObject({ "900": 2.4, "for:900": 1300 });
    expect(withBracketPrices(blank, at(0), at(1300))).toEqual(start);
  });

  it("a price from before the marks is held against what the quote last worked out", () => {
    const at = (calcUnitPrice: number): CautionBreak => ({
      quantity: 500,
      unitPrice: 3,
      unitCost: 1,
      calcUnitPrice,
      priceOverride: true,
    });
    const last = { overrides: { "500": 3 }, breaks: [at(2)] };
    expect(withWorkedPrices({ "500": 3 }, [at(2.5)], last)["worked:500"]).toBe(2);
    // Typed in this save: against what it works out now.
    expect(withWorkedPrices({ "500": 4 }, [at(2.5)], last)["worked:500"]).toBe(2.5);
  });
});

describe("priceCautions", () => {
  it("warns when a bigger quantity costs more each than a smaller one", () => {
    const found = cautions([col(2500, 2.532), col(1000, 2.4), col(5000, 2.2)], {});
    expect(found).toEqual([
      {
        kind: "dearer",
        quantities: [2500],
        message:
          "A bigger quantity costs more each than a smaller one: 2,500 at $2.532 against 1,000 at $2.400.",
      },
    ]);
  });

  it("warns of a price with no cost, seen by its margin where the cost is hidden", () => {
    const free = {
      quantity: 500,
      unitPrice: 0.3,
      calcUnitPrice: 0.3,
      priceOverride: false,
      marginPct: 100,
    };
    expect(priceCautions([{ ...free, unitCost: 0 }], {})[0]?.kind).toBe("no_cost");
    expect(priceCautions([{ ...free, unitCost: null }], {})[0]?.kind).toBe("no_cost");
    expect(priceCautions([{ ...free, unitCost: null, marginPct: null }], {})).toEqual([]);
  });
});
