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
      label: "Cutting die (one-time)",
      kind: "die",
      amount: 0,
      toConfirm: true,
    });
    const tooling = [{ desc: "ZZ plates", cost: 60, billing: "separate", toConfirm: true }];
    expect(oneTime("custom", { tooling })[0]).toMatchObject({ label: "ZZ plates", amount: 0 });
  });
});
