import { describe, expect, it } from "vitest";
import {
  atTodaysRates,
  makeQuotingContext,
  quoteEngine,
  type RollInputs,
  rollStocks,
  rollWithStock,
  runQuote,
  sheeterRates,
  unpricedBoardMessage,
} from "../../src/quoting/index.ts";

/** Rolls sold by the roll (docs/quoting.md, "Rolls"). Made-up prices. */

const stock = {
  label: "ZZ single face",
  pricedBy: "inch",
  cost: 2,
  currency: "USD",
  rollW: 0,
  lengthFt: 250,
  weight: 0,
};
const setup = (cost: number) =>
  makeQuotingContext(
    {
      settings: { fxUSDCAD: 1.5 },
      rates: {
        sheeter: {
          rolls: [{ ...stock, cost }],
          chips: [{ label: "ZZ chip", weight: 100, ton: 900 }],
        },
      },
      books: [],
    },
    "2026-12-01",
  );
const ctx = setup(2);
const engine = quoteEngine("roll");
const inputs = (patch: Partial<RollInputs> = {}): RollInputs =>
  ({
    ...engine.defaults(ctx),
    rollW: 48,
    lengthFt: 250,
    pricedBy: "roll",
    cost: 70,
    currency: "CAD",
    marginPct: 30,
    columns: { mode: "qty", values: [4, 1] },
    ...patch,
  }) as RollInputs;
const breaks = (patch: Partial<RollInputs>) =>
  runQuote("roll", inputs(patch), ctx).result.columns.map((c) => [
    c.qty,
    c.costPerPc,
    c.pricePerPc,
  ]);

describe("a roll sold by the roll", () => {
  it("costs what the supplier charges, however the supplier prices it", () => {
    // 48 in × 250 ft is 1,000 sq ft: one MSF.
    const one = { columns: { mode: "qty" as const, values: [1] } };
    expect(breaks({ ...one, pricedBy: "roll", cost: 70 })).toEqual([[1, 70, 100]]);
    expect(breaks({ ...one, pricedBy: "inch", cost: 1.5 })).toEqual([[1, 72, 102.86]]);
    expect(breaks({ ...one, pricedBy: "msf", cost: 70 })).toEqual([[1, 70, 100]]);
    // 140 lb of it at $1,000 a ton; a roll that weighs 200 lb costs $100.
    const ton = { ...one, pricedBy: "ton" as const, cost: 1000, weightPerMSF: 140 };
    expect(breaks(ton)).toEqual([[1, 70, 100]]);
    expect(breaks({ ...ton, rollWeight: 200 })).toEqual([[1, 100, 142.86]]);
  });

  it("converts US$ at the quote's buying rate, and shares the shipping by the rolls ordered", () => {
    // US$40 is $60; US$20 of shipping is $30 on one roll, $7.50 each on four.
    expect(breaks({ cost: 40, currency: "USD", freight: 20 })).toEqual([
      [1, 90, 128.57],
      [4, 67.5, 96.43],
    ]);
  });

  it("can't go out without the supplier's price, or a weight when it is priced by the ton", () => {
    const why = (patch: Partial<RollInputs>) =>
      unpricedBoardMessage(runQuote("roll", inputs(patch), ctx).result);
    expect(why({})).toBeNull();
    expect(why({ cost: 0 })).toContain("no supplier's price for the roll");
    expect(why({ pricedBy: "ton", weightPerMSF: 0 })).toContain("no weight for a roll");
    expect(why({ pricedBy: "ton", weightPerMSF: 0, rollWeight: 90 })).toBeNull();
  });

  it("offers the rolls on Quoting rates and the reference stock, and takes their price again", () => {
    const stocks = rollStocks(sheeterRates(ctx));
    expect(stocks.map((s) => [s.label, s.pricedBy])).toEqual([
      ["ZZ single face", "inch"],
      ["ZZ chip", "ton"],
    ]);
    const picked = rollWithStock(inputs({ rollWeight: 500 }), stocks[0]!);
    // It comes in any width, so the quote's stays; a weight typed for another roll goes.
    expect(picked).toMatchObject({ rollW: 48, lengthFt: 250, cost: 2, currency: "USD" });
    expect(picked.rollWeight).toBeUndefined();
    const cost = (I: RollInputs) => (atTodaysRates(engine, I, setup(3)) as RollInputs).cost;
    expect(cost(picked)).toBe(3);
    // A price typed for the job stays, and so does one for a length Setup has no price for.
    expect(cost({ ...picked, cost: 2.4 })).toBe(2.4);
    expect(cost({ ...picked, lengthFt: 500 })).toBe(2);
  });

  it("makes an item with no board, size or route, that says who sells it and for how much", () => {
    const I = inputs({
      material: "ZZ single face",
      pricedBy: "inch",
      cost: 1.5,
      currency: "USD",
      supplier: "ZZ Rolls",
      supplierCode: "ZZROLLS",
    });
    const run = runQuote("roll", I, ctx);
    const spec = engine.toSpec(run.inputs, run.result.columns[1]!, ctx);
    expect(spec).toMatchObject({
      description: "ZZ single face roll 48 in × 250 ft",
      style: "Roll",
      board: null,
      blankWidthIn: 0,
      route: [],
      boughtFrom: { supplierCode: "ZZROLLS", price: 72, currency: "USD" },
    });
    // It is not cut from a roll of ours, so it must not count in roll demand.
    expect(spec.rollGrade).toBeUndefined();
    expect(spec.rolls).toBeUndefined();
    expect(spec.jobNotes).toContain(
      "Bought from ZZ Rolls at US$1.50 per inch of width (US$72.00 a roll)",
    );
  });
});
