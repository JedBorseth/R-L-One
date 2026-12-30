import { describe, expect, it } from "vitest";
import type { QuoteTypeId } from "../../src/Quote.ts";
import {
  type BaseInputs,
  type CustomInputs,
  dieSheetLayout,
  type LaminationInputs,
  makeQuotingContext,
  mostOutOnSheet,
  newDieSheet,
  quoteEngine,
  runQuote,
  stockSheetOnBox,
  withNumberOut,
  withSheetSize,
} from "../../src/quoting/index.ts";
import { boxDefaults, defaultBoxesRates } from "../../src/quoting/types/boxes.ts";

/**
 * Finished size (the die, every piece it cuts) and sheet size (the finished size and the trim) on
 * every die-cut quote type, docs/quoting.md, "Finished size and sheet size".
 */

const ctx = makeQuotingContext({ settings: {}, rates: {}, books: [] }, "2026-12-29");
const twoByTwo = { ...newDieSheet(), across: 2, along: 2 };

const priced = (type: QuoteTypeId, patch: object) => {
  const engine = quoteEngine(type);
  const run = runQuote(type, { ...engine.defaults(ctx), ...patch } as BaseInputs, ctx);
  const column = run.result.columns[0]!;
  return { ...run, column, spec: engine.toSpec(run.inputs, column, ctx) };
};
const said = (run: { result: { summary: ReadonlyArray<{ label: string; value: string }> } }) =>
  Object.fromEntries(run.result.summary.map((s) => [s.label, s.value]));

describe("a die and its sheet", () => {
  const piece = { w: 12, l: 20 };

  it("starts one out with an inch of trim, both sides together", () => {
    expect(dieSheetLayout(newDieSheet(), piece)).toMatchObject({
      out: 1,
      finishedW: 12,
      finishedL: 20,
      sheetW: 13,
      sheetL: 21,
    });
  });
  it("adds the trim once, round the whole die, however many are out", () => {
    expect(dieSheetLayout(twoByTwo, piece)).toMatchObject({ out: 4, sheetW: 25, sheetL: 41 });
    // A gap between pieces is part of the die; turned pieces lie the other way.
    expect(dieSheetLayout(twoByTwo, piece, 0.25)).toMatchObject({
      finishedW: 24.25,
      sheetW: 25.25,
    });
    expect(dieSheetLayout({ ...twoByTwo, turned: true }, piece)).toMatchObject({
      finishedW: 40,
      finishedL: 24,
    });
  });
  it("a sheet size typed sets the trim, and can't be smaller than the die", () => {
    expect(withSheetSize(twoByTwo, piece, { sheetW: 24.5 })).toMatchObject({
      trimW: 0.5,
      trimL: 1,
    });
    expect(withSheetSize(twoByTwo, piece, { sheetL: 39 })).toBeNull();
  });
  it("lays a number out as near square as it goes, and the most a sheet takes with its trim", () => {
    expect(withNumberOut(newDieSheet(), 6, piece)).toMatchObject({ across: 3, along: 2 });
    // 48 × 80 cuts 4 × 4 of them with nothing to spare. An inch of trim leaves 3 × 3 = 9, or 12
    // with the pieces turned.
    expect(mostOutOnSheet({ ...newDieSheet(), trimW: 0, trimL: 0 }, piece, 48, 80)).toMatchObject({
      across: 4,
      along: 4,
    });
    expect(mostOutOnSheet(newDieSheet(), piece, 48, 80)).toMatchObject({
      across: 2,
      along: 6,
      turned: true,
    });
    expect(mostOutOnSheet(newDieSheet(), piece, 12, 20)).toBeNull();
  });
});

describe("a die cut box", () => {
  const box = { L: 20, W: 12, msfOverride: 100, columns: { mode: "qty", values: [1000] } };

  it("prices the sheets its number out needs, trim included, and says which size is which", () => {
    const one = priced("diecut", box);
    expect(one.column.orderSheets[0]).toMatchObject({
      sheetW: 13,
      sheetL: 21,
      up: 1,
      sheets: 1000,
    });
    const four = priced("diecut", { ...box, dieSheet: twoByTwo });
    expect(four.column.orderSheets[0]).toMatchObject({
      sheetW: 25,
      sheetL: 41,
      up: 4,
      sheets: 250,
    });
    expect(said(four)).toMatchObject({
      "Finished size (die)": "24 × 40 in · 4 out (2 × 2)",
      "Sheet size": '25 × 41 in · finished size + 1" trim',
    });
    expect(four.spec).toMatchObject({
      blankWidthIn: 12,
      blankLengthIn: 20,
      numberUp: 4,
      layout: { across: 2, along: 2, turned: false },
      dieSize: { widthIn: 24, lengthIn: 40, trimWidthIn: 1, trimLengthIn: 1 },
      orderedSheet: { widthIn: 25, lengthIn: 41, custom: true },
    });
  });
  it("cut from stock keeps the die and takes what is left of the sheet as trim", () => {
    const R = defaultBoxesRates();
    const used = stockSheetOnBox(
      { ...boxDefaults("diecut"), L: 20, W: 12 },
      { sheetW: 48, sheetL: 80 },
      R,
    );
    expect(used?.dieSheet).toMatchObject({ across: 2, along: 6, turned: true });
    const run = priced("diecut", { ...used, msfOverride: 100, columns: box.columns });
    expect(run.column.orderSheets[0]).toMatchObject({ sheetW: 48, sheetL: 80, up: 12 });
    expect(run.spec.dieSize).toEqual({
      widthIn: 40,
      lengthIn: 72,
      trimWidthIn: 8,
      trimLengthIn: 8,
    });
    // Four across uses all 48": there is no trim left, and the quote says so.
    const tight = priced("diecut", {
      ...used,
      msfOverride: 100,
      dieSheet: { ...twoByTwo, across: 4 },
    });
    expect(tight.result.warnings.join(" ")).toMatch(/trim/);
  });
  it("a quote saved before there was a die sheet keeps its sheet and its price", () => {
    const engine = quoteEngine("diecut");
    const { dieSheet: _, ...saved } = engine.defaults(ctx) as unknown as Record<string, unknown>;
    const was = engine.normalize(
      { ...saved, ...box, padSheet: { mode: "stock", stockW: 48, stockL: 80 } },
      ctx,
    );
    expect(was).not.toHaveProperty("dieSheet");
    expect(engine.calc(was, ctx).columns[0]?.orderSheets[0]).toMatchObject({ up: 16, sheets: 63 });
  });
});

describe("a laminated quote die cut out of a sheet", () => {
  const die = { cost: 0, existingId: "" };
  const layered = (type: "lamination" | "custom_lamination", sheet?: object) => {
    const d = quoteEngine(type).defaults(ctx) as unknown as LaminationInputs & {
      layers?: ReadonlyArray<object>;
    };
    const priceOf = (p: object) => ({ ...p, msfOverride: 500 });
    return priced(type, {
      ...(type === "lamination"
        ? { sizeBy: "blank", outer: priceOf(d.outer), inner: priceOf(d.inner) }
        : { layers: d.layers!.slice(0, 2).map(priceOf) }),
      blankW: 12,
      blankL: 20,
      columns: { mode: "qty", values: [2500] },
      dieCut: { machine: "rotary", stripDiff: 0, die, ...(sheet ? { sheet } : {}) },
    });
  };

  it("buys every board at the sheet size, one for each number out", () => {
    for (const type of ["lamination", "custom_lamination"] as const) {
      const run = layered(type, twoByTwo);
      expect(run.column.qty, type).toBe(2500);
      // 625 laminated sheets and 5% spoilage: 657 (⌈656.25⌉) of each board.
      for (const s of run.column.orderSheets) {
        expect(s, type).toMatchObject({ sheetW: 25, sheetL: 41, up: 4, sheets: 657 });
      }
      expect(said(run), type).toMatchObject({
        "Sheet size": '25 × 41 in · finished size + 1" trim',
      });
      // The rows add up to the cost of one piece, and the price is per piece.
      expect(run.column.values.costShown, type).toBeCloseTo(run.column.costPerPc, 8);
      expect(run.column.total, type).toBeCloseTo(run.column.pricePerPc * 2500, 6);
      const cut = run.spec.kit?.pieces[0] ?? run.spec;
      expect(cut, type).toMatchObject({
        blankWidthIn: 12,
        blankLengthIn: 20,
        numberUp: 4,
        dieSize: { widthIn: 24, lengthIn: 40, trimWidthIn: 1, trimLengthIn: 1 },
      });
    }
  });
  it("costs less a piece four out than one, for the same boards and trim", () => {
    for (const type of ["lamination", "custom_lamination"] as const) {
      const one = layered(type, newDieSheet());
      expect(layered(type, twoByTwo).column.costPerPc, type).toBeLessThan(one.column.costPerPc);
    }
  });
  it("one saved with no sheet is laminated piece by piece, as it was", () => {
    for (const type of ["lamination", "custom_lamination"] as const) {
      const run = layered(type);
      expect(run.column.orderSheets[0], type).toMatchObject({ sheetW: 12, sheetL: 20, up: 1 });
      expect(run.spec.dieSize, type).toBeUndefined();
    }
  });
});

describe("a custom die-cut quote", () => {
  const line = (quoteEngine("custom").defaults(ctx) as CustomInputs).board[0]!;
  const custom = (patch: Partial<CustomInputs>) =>
    priced("custom", {
      style: "Die-cut",
      blank: { w: 12, l: 20 },
      columns: { mode: "qty", values: [1000] },
      board: [{ ...line, costPerSheet: 2, dieSheet: twoByTwo }],
      wastePct: 0,
      ...patch,
    });

  it("takes its first line's sheet and outs from the die", () => {
    const run = custom({});
    expect((run.inputs as unknown as CustomInputs).board[0]).toMatchObject({
      sheetW: 25,
      sheetL: 41,
      outs: 4,
    });
    expect(run.column.orderSheets[0]?.sheets).toBe(250);
    expect(run.spec).toMatchObject({
      numberUp: 4,
      dieSize: { widthIn: 24, lengthIn: 40, trimWidthIn: 1, trimLengthIn: 1 },
    });
  });
  it("leaves a sheet that was typed alone, and any other style", () => {
    const typed = { ...line, costPerSheet: 2, sheetW: 30, sheetL: 50, outs: 3 };
    const inputs = (patch: Partial<CustomInputs>) =>
      (custom(patch).inputs as unknown as CustomInputs).board[0];
    expect(inputs({ board: [typed] })).toMatchObject({ sheetW: 30, sheetL: 50, outs: 3 });
    expect(inputs({ style: "RSC", board: [{ ...typed, dieSheet: twoByTwo }] })).toMatchObject({
      sheetW: 30,
      outs: 3,
    });
  });
});
