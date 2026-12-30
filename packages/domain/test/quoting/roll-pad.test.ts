import { describe, expect, it } from "vitest";
import {
  atTodaysRates,
  type BoxesInputs,
  makeQuotingContext,
  type PadRollStock,
  padOffRoll,
  padOnRollStock,
  padRollLayout,
  quoteBoards,
  quoteEngine,
  rollThicknessIn,
  runQuote,
  type SheeterChip,
} from "../../src/quoting/index.ts";

/** Pads cut from a roll (docs/quoting.md, "Pads from a roll"). Every rate here is made up. */

const chip = (ton = 1000): SheeterChip => ({ label: "ZZ 40pt chip", weight: 100, ton });
const setup = (ton?: number, boxes: Record<string, unknown> = {}) =>
  makeQuotingContext(
    {
      settings: { oversPct: 0 },
      rates: {
        sheeter: { chips: [chip(ton)] },
        partition: { rollWidths: [36, 42, 48], maxSheetL: 80 },
        boxes: { wasteNormal: 1.05, wasteSmall: 1.2, smallSqft: 5000, dcTrim: 1, ...boxes },
      },
      books: [],
    },
    "2026-12-01",
  );
const ctx = setup();
const pad = quoteEngine("pad");

const quote = (
  patch: Partial<BoxesInputs> = {},
  stock: Partial<PadRollStock> = {},
  at = ctx,
): BoxesInputs => {
  const on = padOnRollStock(pad.defaults(at) as BoxesInputs, chip());
  return pad.normalize(
    {
      ...on,
      L: 11,
      W: 12,
      gpPct: 0,
      columns: { mode: "qty", values: [20000] },
      ...patch,
      rollStock: { ...on.rollStock, ...stock },
    },
    at,
  ) as BoxesInputs;
};
const first = (inputs: BoxesInputs, at = ctx) => runQuote("pad", inputs, at).result.columns[0]!;
const spec = (inputs: BoxesInputs, at = ctx) => {
  const run = runQuote("pad", inputs, at);
  return pad.toSpec(run.inputs, run.result.columns[0]!, at);
};

describe("how pads lie on a roll", () => {
  const sheeted = {
    widths: [36, 42, 48],
    maxL: 80,
    dieCut: false,
    numberOut: null,
    trim: 1,
    gutter: 0,
  };

  it("takes the roll width and way round that waste least", () => {
    // 11 × 12: 3 of the 12 across a 36 leave nothing; 4 across a 48 do too, with more a cut.
    expect(padRollLayout({ w: 12, l: 11 }, sheeted)).toMatchObject({
      rollW: 48,
      across: 4,
      out: 4,
      turned: false,
      cutL: 11,
      trimW: 0,
      wastePct: 0,
    });
    // 13 × 20: two 20s fill 40 of a 42 (turned); three 13s 39 of it.
    expect(padRollLayout({ w: 13, l: 20 }, sheeted)).toMatchObject({
      rollW: 42,
      across: 2,
      turned: true,
      cutL: 13,
      trimW: 2,
    });
  });

  it("lays a die inside its trim, as many out as asked for or as fit", () => {
    const die = { ...sheeted, dieCut: true };
    // 48 − 1 trim takes 3 of 12 across, 80 − 1 takes 7 of 11 along; turned, 4 × 6 is more.
    expect(padRollLayout({ w: 12, l: 11 }, { ...die, widths: [48] })).toMatchObject({
      across: 4,
      along: 6,
      turned: true,
      finishedW: 44,
      finishedL: 72,
      cutL: 73,
    });
    const four = padRollLayout({ w: 12, l: 11 }, { ...die, numberOut: 4 });
    expect(four).toMatchObject({ out: 4 });
    // 97 is prime and fits neither in a row nor in a line.
    expect(padRollLayout({ w: 12, l: 11 }, { ...die, numberOut: 97 })).toBeNull();
  });

  it("gives none for a pad no roll takes", () => {
    expect(padRollLayout({ w: 49, l: 81 }, sheeted)).toBeNull();
    expect(padRollLayout({ w: 0, l: 11 }, sheeted)).toBeNull();
  });

  it("reads the thickness from the points in the name, else from the weight", () => {
    const stock = quote().rollStock!;
    expect(rollThicknessIn(stock)).toBeCloseTo(0.04, 6);
    expect(rollThicknessIn({ ...stock, material: "ZZ kraft", weightPerMSF: 110 })).toBeCloseTo(
      0.04,
      6,
    );
  });
});

describe("a pad quoted from a roll", () => {
  it("prices a sheeted pad off the roll by hand", () => {
    // $1,000 a ton at 100 lb/MSF is $50/MSF. 12 × 11 fills a 48" roll: 0.91667 sq ft.
    const c = first(quote());
    expect(c.values.perMSF).toBeCloseTo(50, 9);
    expect(c.values.material).toBeCloseTo(((50 * 0.9166667) / 1000) * 1.05, 6);
    expect(c.costPerPc).toBeCloseTo(
      Number(c.values.material) + Number(c.values.m_sheeter) + Number(c.values.setup),
      9,
    );
    // 5,000 cuts of 11 inches.
    expect([c.values.cuts, c.values.linFt]).toEqual([5000, 4583]);
    expect(c.unpriced).toBeUndefined();
    expect(c.values.m_guillotine).toBeUndefined();
  });

  it("pays for the trim across the roll", () => {
    // Held to a 40" roll, 3 of 12 leave 4": 40 × 11 ÷ 3 a pad.
    const c = first(quote({}, { rollW: 40 }));
    expect(c.values.material).toBeCloseTo((((50 * 40 * 11) / 144 / 3) * 1.05) / 1000, 6);
  });

  it("die cuts: the sheeter runs sheets, then the cutter, and a new die is billed once", () => {
    const inputs = quote(
      { dcMachine: "rotary", die: { cost: 400, number: "" } },
      { cut: "die", rollW: 48, numberOut: 4 },
    );
    const { result } = runQuote("pad", inputs, ctx);
    const c = result.columns[0]!;
    const sheeted = first(quote());
    // A sheeter run is 4 pads instead of 1.
    expect(c.values.m_sheeter).toBeCloseTo(Number(sheeted.values.m_sheeter) / 4, 9);
    expect(Number(c.values.m_rotary)).toBeGreaterThan(0);
    expect(result.oneTime.map((x) => [x.kind, x.amount])).toEqual([["die", 400]]);
    expect(runQuote("pad", quote({ die: inputs.die }), ctx).result.oneTime).toEqual([]);
  });

  it("charges a small run the small-run waste and handling", () => {
    const c = first(quote({ columns: { mode: "qty", values: [100] } }));
    expect(c.values.material).toBeCloseTo(((50 * 0.9166667) / 1000) * 1.2, 6);
    expect(Number(c.values.handling)).toBeGreaterThan(0);
    expect(first(quote()).values.handling).toBe(0);
  });

  it("has no price without the roll's cost, its weight or a roll the pad fits", () => {
    expect(first(quote({}, { costPerTon: 0 })).unpriced).toMatch(/cost per ton/);
    expect(first(quote({}, { weightPerMSF: 0 })).unpriced).toMatch(/weight per MSF/);
    expect(first(quote({ L: 90, W: 60 })).unpriced).toMatch(/doesn't fit/);
  });

  it("buys no board from the price books", () => {
    expect(quoteBoards("pad", quote())).toEqual([]);
    expect(quoteBoards("pad", padOffRoll(quote()))).toHaveLength(1);
  });

  it("puts the roll grade, the roll and the route on the item, and no board", () => {
    const sheeted = spec(quote());
    expect(sheeted).toMatchObject({
      style: "Pad",
      board: null,
      rollGrade: "ZZ 40pt chip",
      numberUp: 1,
      dieCut: false,
      sheets: [],
    });
    expect(sheeted.route.map((r) => r.machineKey)).toEqual(["sheeter"]);
    expect(sheeted.rolls).toMatchObject([
      { rollW: 48, sheetL: 11, sheets: 5000, linFt: 4583, lbs: 1833, perTon: 1000 },
    ]);
    const die = spec(
      quote({ dcMachine: "flatbed", stripDiff: 2 }, { cut: "die", rollW: 48, numberOut: 4 }),
    );
    expect(die.route.map((r) => r.machineKey)).toEqual(["sheeter", "flatbed", "stripping"]);
    expect(die).toMatchObject({ numberUp: 4, dieCut: true, orderedSheet: { widthIn: 48 } });
    expect(die.rolls![0]!.sheets).toBe(5000);
  });

  it("adds the overs to the roll, not to the price", () => {
    const line = { auto: true, sheetW: 0, sheetL: 0, up: 1, oversPct: 10 };
    const more = quote({ orderSheets: [line] });
    expect(spec(more).rolls![0]!.sheets).toBe(5500);
    expect(first(more).pricePerPc).toBe(first(quote()).pricePerPc);
  });

  it("takes today's roll price when quoted again, but keeps one somebody typed", () => {
    const today = setup(1200);
    const again = (inputs: BoxesInputs) =>
      (atTodaysRates(pad, JSON.parse(JSON.stringify(inputs)), today) as BoxesInputs).rollStock;
    expect(again(quote())).toMatchObject({ costPerTon: 1200, weightPerMSF: 100 });
    expect(again(quote({}, { costPerTon: 900 }))).toMatchObject({ costPerTon: 900 });
  });

  it("leaves a pad cut from board as it was", () => {
    const board = pad.defaults(ctx) as BoxesInputs;
    expect(board.rollStock).toBeUndefined();
    expect(padOffRoll(quote({ L: board.L, W: board.W })).machines).toEqual(board.machines);
    expect(atTodaysRates(pad, board, ctx)).toEqual(board);
  });

  it("records what it is printed in only off a roll", () => {
    const jobPrint = { inks: [{ name: "Black", kind: "stock" }] };
    const roll = pad.normalize({ ...quote(), jobPrint }, ctx);
    expect(pad.describe(roll, ctx).lines.join()).toContain("Printed");
    expect(pad.normalize({ ...padOffRoll(quote()), jobPrint }, ctx).jobPrint).toBeUndefined();
  });
});
