import { describe, expect, it } from "vitest";
import type { QuoteTypeId } from "../../src/Quote.ts";
import {
  makeQuotingContext,
  quoteEngine,
  quoteEngines,
  runQuote,
} from "../../src/quoting/index.ts";

// No books or rates: one-time charges don't depend on either.
const ctx = makeQuotingContext({ settings: {}, rates: {}, books: [] }, "2026-12-01");
const oneTime = (type: QuoteTypeId, patch: Record<string, unknown>) =>
  runQuote(type, { ...quoteEngine(type).defaults(ctx), ...patch }, ctx).result.oneTime;

describe("plates, dies and tooling", () => {
  it("every quote type takes them as extra one-time charges, out of the unit price", () => {
    for (const e of quoteEngines()) {
      const plain = runQuote(e.id, e.defaults(ctx), ctx);
      const run = runQuote(
        e.id,
        {
          ...e.defaults(ctx),
          oneTimeCharges: [
            { label: "Cutting die", amount: 300 },
            { label: "", amount: 25.5 },
            { label: "Printing plates", amount: 0, toConfirm: true },
            { label: "Nothing typed yet", amount: 0 },
          ],
        },
        ctx,
      );
      expect(run.result.oneTime, e.id).toEqual([
        ...plain.result.oneTime,
        { key: "extra0", label: "Cutting die", kind: "die", amount: 300 },
        { key: "extra1", label: "Tooling", kind: "tooling", amount: 25.5 },
        {
          key: "extra2",
          label: "Printing plates",
          kind: "plates",
          amount: 0,
          toConfirm: true,
        },
      ]);
      expect(run.result.columns, e.id).toEqual(plain.result.columns);
    }
  });

  it("leaves a quote with none exactly as it was saved", () => {
    for (const e of quoteEngines()) {
      const inputs = e.normalize(e.defaults(ctx), ctx);
      expect(JSON.stringify(inputs), e.id).not.toMatch(/oneTimeCharges|toConfirm|ToConfirm/);
      expect(e.normalize(inputs, ctx), e.id).toEqual(inputs);
    }
  });

  it("holds the plates' own field to be confirmed, but only where the job prints", () => {
    const print = { colours: 2, coverage: 20, plateCost: 400, toConfirm: true };
    expect(oneTime("slotted", { print })).toEqual([
      { key: "plates", label: "Printing plates", kind: "plates", amount: 0, toConfirm: true },
    ]);
    expect(oneTime("slotted", { print, machines: { aopack: true } })).toEqual([]);
    expect(oneTime("slotted", { print: { ...print, toConfirm: undefined } })[0]?.amount).toBe(400);
  });

  it("says when nothing says what a die costs, on every type that needs one", () => {
    const said = (type: QuoteTypeId, patch: Record<string, unknown>) =>
      runQuote(type, { ...quoteEngine(type).defaults(ctx), ...patch }, ctx).result.warnings.filter(
        (w) => w.startsWith("Die cut, and nothing says what the die costs"),
      );
    const step = (workcenterId: string) => ({
      ops: [{ workcenterId, desc: "ZZ cut", setupMin: 20, runPerHr: 500, basis: "units" }],
    });
    const after = (die: object) => ({ dieCut: { machine: "flatbed", stripDiff: 0, die } });
    const answers = [
      { cost: 250, number: "" },
      { cost: 0, number: "ZZ-1" },
      { cost: 0, number: "", toConfirm: true },
      { cost: 0, number: "", status: "on_file" },
    ];
    for (const [type, patch] of [
      ["diecut", (die: object) => ({ die })],
      ["lamination", after],
      ["custom_lamination", after],
    ] as const) {
      expect(said(type, patch({ cost: 0, number: "" })), type).toHaveLength(1);
      for (const die of answers) expect(said(type, patch(die)), type).toEqual([]);
      // Listed with the other one-time charges instead.
      const oneTimeCharges = [{ label: "Cutting die", amount: 300 }];
      const listed = { ...patch({ cost: 0, number: "" }), oneTimeCharges };
      expect(said(type, listed), type).toEqual([]);
    }
    expect(said("partition", {})).toHaveLength(1);
    expect(said("partition", { dieRef: "ZZ-1" })).toEqual([]);

    // A custom quote has it among its tooling.
    const die = { desc: "Cutting die", cost: 0, billing: "separate" };
    for (const centre of ["wc_flatbed", "box:rotary"]) {
      expect(said("custom", step(centre)), centre).toHaveLength(1);
      expect(said("custom", { ...step(centre), tooling: [die] }), centre).toHaveLength(1);
      expect(said("custom", { ...step(centre), dieRef: "ZZ-1" }), centre).toEqual([]);
    }
    for (const t of [{ cost: 90 }, { toConfirm: true }, { status: "on_file" }]) {
      expect(said("custom", { ...step("wc_flatbed"), tooling: [{ ...die, ...t }] })).toEqual([]);
    }
    expect(said("custom", { ...step("wc_cnc"), style: "Die-cut" })).toEqual([]);
    for (const type of ["slotted", "pad", "tray", "sheeter", "kitting", "custom"] as const) {
      expect(said(type, {}), type).toEqual([]);
    }
  });

  it("holds a new die to be confirmed, its number known or not", () => {
    const die = { cost: 250, number: "", toConfirm: true };
    expect(oneTime("diecut", { die })).toEqual([
      { key: "die", label: "Cutting die", kind: "die", amount: 0, toConfirm: true },
    ]);
    const numbered = { ...die, number: "ZZ-1" };
    expect(oneTime("diecut", { die: numbered })).toEqual(oneTime("diecut", { die }));
    expect(oneTime("diecut", { die: { cost: 250, number: "ZZ-1" } })[0]?.amount).toBe(250);
    expect(oneTime("diecut", { die: { cost: 0, number: "ZZ-1" } })).toEqual([]);
    // Saved when a die number hid the cost under it: still an existing die, at no charge.
    for (const cost of [0, 250])
      expect(oneTime("diecut", { die: { cost, existingId: "ZZ-1", toConfirm: true } })).toEqual([]);
    expect(oneTime("partition", { diecut: true, dieCost: 90, dieToConfirm: true })[0]).toEqual({
      key: "die",
      label: "Cutting die",
      kind: "die",
      amount: 0,
      toConfirm: true,
    });
    const tooling = [{ desc: "ZZ plates", cost: 60, billing: "separate", toConfirm: true }];
    expect(oneTime("custom", { tooling })[0]).toMatchObject({ label: "ZZ plates", amount: 0 });
  });
});
