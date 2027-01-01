import { describe, expect, it } from "vitest";
import {
  cutterRates,
  cutterRatesDiffer,
  FITS_MACHINES,
  joinOfSteps,
  makeQuotingContext,
  type QuotingContext,
  quoteEngine,
  quoteFreight,
  runQuote,
} from "../../src/quoting/index.ts";

/**
 * What a quote says instead of letting somebody assume it: two prices for one sheet, two rates
 * for one machine, a box nobody checked can be made, freight that is not in the price. Made-up
 * rates; each expectation is worked in its comment.
 */

const plain = makeQuotingContext({ settings: {}, rates: {}, books: [] }, "2026-12-31");
const summaryOf = (id: Parameters<typeof runQuote>[0], patch: object, ctx: QuotingContext) => {
  const { result } = runQuote(id, { ...quoteEngine(id).defaults(ctx), ...patch }, ctx);
  return {
    result,
    line: (label: RegExp) => result.summary.find((s) => label.test(s.label))?.value,
  };
};

describe("one sheet quoted two ways", () => {
  const sheet = {
    sheetW: 40,
    sheetL: 48,
    costPerTon: 1000,
    weightPerMSF: 110,
    columns: { mode: "qty", values: [300, 20000] },
  };

  it("has the pad's price at the short run, which carries its set-up, on the sheeter quote", () => {
    const { result } = summaryOf("sheeter", sheet, plain);
    const said = result.warnings.filter((w) => w.startsWith("As a pad off the roll"));
    expect(said).toHaveLength(1);
    const pad = runQuote(
      "pad",
      {
        ...quoteEngine("pad").defaults(plain),
        L: 48,
        W: 40,
        machines: {},
        rollStock: {
          material: (quoteEngine("sheeter").defaults(plain) as unknown as { material: string })
            .material,
          costPerTon: 1000,
          weightPerMSF: 110,
          cut: "sheeted",
        },
        columns: { mode: "qty", values: [300] },
        gpByCol: { q300: result.columns[0]!.gpPct },
      },
      plain,
    ).result.columns[0]!;
    expect(said[0]).toContain(
      `$${pad.pricePerPc.toFixed(3)} at 300, not $${result.columns[0]!.pricePerPc.toFixed(3)}`,
    );
    expect(pad.pricePerPc).toBeGreaterThan(result.columns[0]!.pricePerPc);
  });

  it("says the margin the pad was priced at, which a new pad quote need not start at", () => {
    const said = (patch: object) =>
      summaryOf(
        "sheeter",
        { ...sheet, columns: { mode: "qty", values: [300, 400] }, ...patch },
        plain,
      ).result.warnings.find((w) => w.startsWith("As a pad off the roll"));
    // A 50% markup is a third of the price.
    expect(said({ markupPct: 50 })).toMatch(
      /^As a pad off the roll at this quote's 33\.3% margin, /,
    );
    // Two margins are each beside their own quantity.
    const two = said({ markupPct: 50, gpByCol: { q400: 20 } });
    expect(two).toContain("at this quote's margins, ");
    expect(two).toMatch(/ at 300 \(33\.3% margin\), not .+ at 400 \(20\.0% margin\), not /);
  });

  it("is not compared once it is laminated, which a pad is not", () => {
    const { result } = summaryOf("sheeter", { ...sheet, laminate: true }, plain);
    expect(result.warnings.join()).not.toContain("As a pad");
  });
});

describe("one die cutter, one rate", () => {
  const rotary = (over: object) => ({
    machines: [{ key: "rotary", label: "Rotary", wages: 150, pcsPerHr: 1000, ...over }],
  });

  it("names the rate a quote used, where it is entered, and what the other types charge", () => {
    const ctx = makeQuotingContext(
      { settings: {}, rates: { boxes: rotary({ noBen: false }) }, books: [] },
      "2026-12-31",
    );
    const [box, ...others] = cutterRates("rotary", ctx);
    expect(box).toMatchObject({ table: "Boxes" });
    expect(box!.hourly).toBeGreaterThan(150);
    expect(box!.from).toMatch(/^Quoting rates › Boxes, \$150\.00 plus .+% benefits$/);
    expect(others.length).toBeGreaterThan(0);
    expect(cutterRatesDiffer("rotary", ctx)).toContain(
      `$${box!.hourly.toFixed(2)} an hour on Boxes`,
    );
    const { line } = summaryOf("diecut", { L: 20, W: 15, dcMachine: "rotary" }, ctx);
    expect(line(/^Rotary die cutter rate$/)).toContain(
      `$${box!.hourly.toFixed(2)} an hour, from Quoting rates › Boxes`,
    );
  });

  it("says nothing of the others when they cost the same", () => {
    const rates = cutterRates("rotary", plain);
    const same = rates.every((r) => Math.abs(r.hourly - rates[0]!.hourly) < 0.005);
    expect(cutterRatesDiffer("rotary", plain) === null).toBe(same);
  });
});

describe("a box and the machines it runs on", () => {
  const big = { L: 60, W: 40, D: 48 };

  it("says its machines were not checked when Setup has no sheet limits for them", () => {
    const { line } = summaryOf("slotted", big, plain);
    expect(line(new RegExp(`^${FITS_MACHINES}$`))).toMatch(/^Not checked/);
  });
});

describe("the freight beside the prices", () => {
  it("is each quantity's order total, and is read the same from what is left without costs", () => {
    const results = {
      columns: [
        { qty: 500, values: { freightPc: 0.5 } },
        { qty: 1000, values: { freightPc: 0.25 } },
        { qty: 2000, values: { freightPc: 0 } },
      ],
    };
    const freight = [
      { quantity: 500, each: 0.5, total: 250 },
      { quantity: 1000, each: 0.25, total: 250 },
    ];
    expect(quoteFreight(results)).toEqual(freight);
    expect(quoteFreight({ freight })).toEqual(freight);
    expect(quoteFreight(null)).toEqual([]);
  });
});

describe("the Join of a quote's own steps", () => {
  it.each([
    [["Print, fold & glue", "Bundle & pallet"], "Glued"],
    [["Stitch the corners"], "Stitched"],
    [["Tape the seam"], "Taped"],
    // Two ways of closing is nobody's answer, and a laminator's glue joins no box.
    [["Glue", "Stitch"], ""],
    [["Laminating: glue the sheet"], ""],
  ])("%j is %j", (steps, join) => {
    expect(joinOfSteps(steps)).toBe(join);
  });
});
