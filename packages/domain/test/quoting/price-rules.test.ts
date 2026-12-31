import { describe, expect, it } from "vitest";
import { QuotingMachine } from "../../src/Quote.ts";
import { withIntake } from "../../src/QuoteIntake.ts";
import {
  type BoxesInputs,
  boxesRates,
  type LaminationInputs,
  makeQuotingContext,
  otherUnitPrice,
  priceBreaks,
  quoteEngine,
  runQuote,
} from "../../src/quoting/index.ts";

// Placeholder rates and made-up ZZ figures: each test is one rule about how a price is worked out.
const setup = { settings: {}, rates: {}, books: [] };
const ctx = makeQuotingContext(setup, "2026-12-01");
const qty = (...values: ReadonlyArray<number>) => ({ mode: "qty" as const, values });

describe("a supplier's price by quantity", () => {
  const part = (over: object) => ({
    kind: "bought_in",
    label: "ZZ part",
    cost: 0.75,
    costs: [
      { quantity: 1500, cost: 0.75 },
      { quantity: 6000, cost: 0.6 },
    ],
    per: "piece",
    markup: false,
    ...over,
  });
  const added = (over: object, ...values: ReadonlyArray<number>) => {
    const inputs = { ...quoteEngine("pad").defaults(ctx), columns: qty(...values) };
    const plain = runQuote("pad", inputs, ctx).result;
    const run = runQuote("pad", { ...inputs, priceExtras: [part(over)] }, ctx).result;
    return {
      each: run.columns.map((c, i) => c.costPerPc - plain.columns[i]!.costPerPc),
      warnings: run.warnings.filter((w) => w.startsWith("ZZ part")),
    };
  };

  it("goes on its own break, and the break below holds in between", () => {
    const { each, warnings } = added({}, 1500, 3000, 6000, 10000);
    [0.75, 0.75, 0.6, 0.6].forEach((v, i) => {
      expect(each[i]).toBeCloseTo(v, 8);
    });
    expect(warnings).toEqual([]);
  });

  it("says when a break has no price of its own to go by", () => {
    expect(added({}, 500, 1500).warnings[0]).toContain("no price for 500");
    // A price for the lot is for that lot: 3,000 is not covered by the one for 1,500.
    expect(added({ per: "order" }, 1500, 3000).warnings[0]).toContain("no price for 3,000");
  });
});

it("starts a partition at the height asked for, not the worked example's", () => {
  const started = withIntake(quoteEngine("partition").defaults(ctx), {
    length: 12,
    width: 10,
    depth: 8,
  });
  expect(started).toMatchObject({ L: 12, W: 10, H: 8 });
});

it("gives one second price for a partition: the screen's is the copy's", () => {
  const inputs = {
    ...quoteEngine("partition").defaults(ctx),
    bothWays: true,
    columns: qty(333, 500, 1000, 2500, 5000, 7777),
  };
  for (const H of [8, 9.3, 11.1, 13.125]) {
    const { result } = runQuote("partition", { ...inputs, H }, ctx);
    priceBreaks(result, {}).forEach((b, i) => {
      expect(otherUnitPrice(result.otherPrice!, b.quantity, b.unitPrice)).toBe(
        result.columns[i]!.values.otherWay,
      );
    });
  }
});

describe("the glue tab of a laminated box", () => {
  const says = (inputs: unknown) =>
    runQuote("lamination", inputs, ctx).result.warnings.some((w) => w.startsWith("Gluing"));

  it("is glued on a new quote, and said when it is not", () => {
    const d = quoteEngine("lamination").defaults(ctx);
    expect(d).toMatchObject({ gluing: { difficulty: 1 } });
    expect(says(d)).toBe(false);
    const { gluing: _, ...bare } = d as typeof d & { gluing?: unknown };
    expect(says(bare)).toBe(true);
    expect(says({ ...bare, sizeBy: "blank", blankW: 20, blankL: 30 })).toBe(false);
  });
});

describe("a die cut sheet and the machine", () => {
  const rates = {
    boxes: {
      machines: boxesRates(undefined).machines.map((m) =>
        m.key === "rotary" ? { ...m, machineCode: "ZZROT" } : m,
      ),
    },
  };
  const at = (limits: object) => {
    const machine = new QuotingMachine({
      code: "ZZROT",
      description: "ZZ rotary",
      operators: 1,
      runSpeed: 0,
      setupMinutes: 0,
      labourRate: 0,
      variableRate: 0,
      fixedRate: 0,
      ...limits,
    });
    const on = makeQuotingContext({ ...setup, rates, machines: [machine] }, "2026-12-01");
    const d = quoteEngine("diecut").defaults(on) as object;
    return runQuote("diecut", { ...d, dcMachine: "rotary" }, on).result;
  };
  const misfits = (limits: object) => at(limits).warnings.filter((w) => w.includes("may not fit"));

  it("warns when the sheet is outside the machine's limits", () => {
    expect(misfits({ maxSheetWidth16ths: 16 })[0]).toMatch(/over the 1 in most it takes in width/);
    expect(misfits({ maxSheetWidth16ths: 16_000, maxSheetLength16ths: 16_000 })).toEqual([]);
  });

  it("says the sheet was not checked when Setup has no limits", () => {
    expect(misfits({})).toEqual([]);
    expect(at({}).summary.find((s) => s.label === "Fits the machine")?.value).toMatch(
      /^Not checked/,
    );
  });
});

describe("a material line can be worked out from what is beside it", () => {
  const value = (values: Readonly<Record<string, unknown>>, key: string) => Number(values[key]);

  it("names a pad's waste and its custom sheet's set-up", () => {
    const pad = quoteEngine("pad").defaults(ctx) as BoxesInputs;
    const inputs = {
      ...pad,
      msfOverride: 100,
      padSheet: { ...pad.padSheet, mode: "custom" as const },
      columns: qty(20000),
    };
    const { columns, rows } = runQuote("pad", inputs, ctx).result;
    const v = columns[0]!.values;
    const board = (value(v, "sqft") / 20000 / 1000) * 100;
    expect(value(v, "materialCustom") * 20000).toBeCloseTo(boxesRates(ctx).padCustomSetup, 6);
    expect(board + value(v, "materialWaste") + value(v, "materialCustom")).toBeCloseTo(
      value(v, "material"),
      6,
    );
    expect(rows.map((r) => r.label)).toContain("Of that, waste (5%)");
  });

  it("names it for each piece of a laminated box", () => {
    const base = quoteEngine("lamination").defaults(ctx) as LaminationInputs;
    const inputs = {
      ...base,
      outer: { ...base.outer, msfOverride: 100 },
      inner: { ...base.inner, msfOverride: 100 },
      columns: qty(20000),
    };
    const { columns, rows } = runQuote("lamination", inputs, ctx).result;
    const v = columns[0]!.values;
    expect(value(v, "outerBoardWaste")).toBeCloseTo((value(v, "outerBoard") * 0.05) / 1.05, 8);
    expect(rows.map((r) => r.label)).toEqual(
      expect.arrayContaining(["Outer — of that, waste (5%)", "Inner — of that, waste (5%)"]),
    );
  });
});

describe("what the customer's copy says of an extra", () => {
  const said = (type: "pad" | "custom", extras: ReadonlyArray<object>, over: object = {}) =>
    runQuote(type, { ...quoteEngine(type).defaults(ctx), ...over, priceExtras: extras }, ctx)
      .description;
  const coating = { kind: "outside", label: "ZZ wax coating", cost: 1, per: "piece" };

  it("names the ones ticked, without their supplier", () => {
    expect(said("pad", [{ ...coating, supplier: "ZZ Coaters" }]).lines.join()).not.toContain("ZZ");
    const lines = said("pad", [{ ...coating, supplier: "ZZ Coaters", printed: true }]).lines;
    expect(lines.at(-1)).toBe("ZZ wax coating");
  });

  it("calls a bought-in item by its name, not Custom", () => {
    const tape = { ...coating, kind: "bought_in", label: "ZZ clear tape" };
    const bare = { style: "Custom", board: [], dims: { L: 0, W: 0, D: 0 }, print: null };
    expect(said("custom", [tape], bare)).toMatchObject({
      title: "ZZ clear tape",
      lines: ["ZZ clear tape"],
    });
    expect(said("custom", [coating], bare).title).toBe("Custom");
  });
});
