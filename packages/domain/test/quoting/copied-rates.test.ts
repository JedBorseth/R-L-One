import { describe, expect, it } from "vitest";
import type { QuoteTypeId } from "../../src/Quote.ts";
import { atTodaysRates, quoteEngine, runQuote } from "../../src/quoting/index.ts";
import { contextWith, QUOTE_TYPES } from "./support.ts";

/** Quoting a job again at today's rates (docs/quoting.md, "Rates copied onto a quote"). */

// Made-up rates: everything Setup copies onto a quote, before and after it changed.
const setup = (rates: Record<string, unknown>) => contextWith({ rates });
const chips = (ton: number) => [{ label: "ZZ roll", weight: 100, ton }];
const before = setup({
  partition: { chip: { label: "ZZ chip", prices: [100, 90, 80, 70, 60] } },
  sheeter: { chips: chips(1000), lamHourly: 50, lamPcsHr: 400 },
  lamination: { ratePerPerson: 20, crew: 2 },
  kitting: { ratePerPerson: 20 },
});
const today = setup({
  partition: { chip: { label: "ZZ chip", prices: [110, 99, 88, 77, 66] } },
  sheeter: { chips: chips(1200), lamHourly: 60, lamPcsHr: 500 },
  lamination: { ratePerPerson: 25, crew: 3 },
  kitting: { ratePerPerson: 25 },
});

// biome-ignore lint/suspicious/noExplicitAny: reads into each type's own inputs.
type AnyInputs = any;
const saved = (type: QuoteTypeId, patch: (d: AnyInputs) => object = () => ({})): AnyInputs => {
  const d = quoteEngine(type).defaults(before) as AnyInputs;
  // As a quote is stored: normalized, then JSON.
  return JSON.parse(
    JSON.stringify(quoteEngine(type).normalize({ ...d, ...patch(d) }, before)),
  ) as AnyInputs;
};
const again = (type: QuoteTypeId, inputs: unknown) =>
  atTodaysRates(quoteEngine(type), inputs, today) as AnyInputs;
const roll = { material: "ZZ roll", costPerTon: 1000, weightPerMSF: 100 };
const kitLine = (d: AnyInputs) => ({ lines: [{ ...d.lines[0], task: "Pack", rate: 20 }] });

describe("quoting a job again at today's rates", () => {
  const prices = (type: QuoteTypeId, inputs: unknown) =>
    runQuote(type, inputs, today).result.columns.map((c) => c.pricePerPc);

  it.each(QUOTE_TYPES)("prices %s as a new quote for the same job would be", (type) => {
    // What a roll copies besides; the others read Setup every time they are priced.
    const was =
      type === "sheeter"
        ? saved(type, (d) => ({
            ...roll,
            laminate: true,
            setupFigures: { ...d.setupFigures, costPerTon: 1000, weightPerMSF: 100 },
          }))
        : saved(type);
    const fresh = {
      ...quoteEngine(type).defaults(today),
      marginPct: was.marginPct,
      ...(type === "sheeter" ? { ...roll, costPerTon: 1200, laminate: true } : {}),
    };
    expect(prices(type, again(type, was))).toEqual(prices(type, fresh));
  });

  it.each([
    ["partition", undefined],
    ["sheeter", () => roll],
    ["lamination", undefined],
    ["custom_lamination", undefined],
    ["kitting", kitLine],
  ] as const)("moves the prices of the types that copy them: %s", (type, patch) => {
    const was = saved(type, patch);
    expect(prices(type, again(type, was))[0]).toBeGreaterThan(prices(type, was)[0]!);
  });

  it("keeps a figure somebody typed for the job", () => {
    const chip = again(
      "partition",
      saved("partition", (d) => ({ chipPrices: [55, ...d.chipPrices.slice(1)] })),
    );
    expect(chip.chipPrices).toEqual([55, 99, 88, 77, 66]);
    const lam = again(
      "lamination",
      saved("lamination", (d) => ({ lam: { ...d.lam, crew: 5 } })),
    );
    expect(lam.lam).toMatchObject({ crew: 5, ratePerPerson: 25 });
    const kit = again(
      "kitting",
      saved("kitting", (d) => ({
        lines: [
          { ...d.lines[0], id: "a", rate: 31, setupRate: 20 },
          { ...d.lines[0], id: "b", rate: 20, setupRate: 20 },
        ],
      })),
    );
    expect(kit.lines.map((l: AnyInputs) => l.rate)).toEqual([31, 25]);
  });

  it("on a quote saved before Setup's figures were kept, takes the prices and leaves the job's own", () => {
    const old = (inputs: AnyInputs) => {
      const { setupFigures: _, ...rest } = inputs;
      return rest;
    };
    expect(again("lamination", old(saved("lamination"))).lam).toMatchObject({
      crew: 2,
      ratePerPerson: 25,
    });
    expect(again("partition", old(saved("partition"))).chipPrices).toEqual([110, 99, 88, 77, 66]);
    // Another chipboard is not the one on Setup's list: its prices were typed.
    const other = old(saved("partition", () => ({ chipLabel: "ZZ other" })));
    expect(again("partition", other).chipPrices).toEqual([100, 90, 80, 70, 60]);
    const sheet = old(saved("sheeter", () => ({ ...roll, material: "ZZ other" })));
    expect(again("sheeter", sheet)).toMatchObject({
      costPerTon: 1000,
      lamHourly: 60,
      lamPcsHr: 400,
    });
  });

  it("only happens when asked: saving a quote keeps what it has", () => {
    const was = saved("partition");
    expect(runQuote("partition", was, today).inputs).toMatchObject({
      chipPrices: [100, 90, 80, 70, 60],
    });
  });
});
