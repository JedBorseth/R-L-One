import { describe, expect, it } from "vitest";
import type { QuoteTypeId } from "../../src/Quote.ts";
import { DEFAULT_SETTINGS, makeQuotingContext } from "../../src/quoting/common.ts";
import { QUOTE_ENGINES, quoteEngine, runQuote } from "../../src/quoting/index.ts";
import type { BaseInputs } from "../../src/quoting/types.ts";

// Made-up default rates, no price books: every board is priced by a typed $/MSF.
const ctx = makeQuotingContext({ settings: DEFAULT_SETTINGS, rates: {}, books: [] }, "2026-12-12");

/** A quote of each type that prices from the defaults. */
const inputsOf = (id: QuoteTypeId): BaseInputs => {
  const d = quoteEngine(id).defaults(ctx) as BaseInputs & Record<string, unknown>;
  if (id === "lamination") {
    const piece = (k: string) => ({ ...(d[k] as Record<string, unknown>), msfOverride: 100 });
    return { ...d, outer: piece("outer"), inner: piece("inner") } as BaseInputs;
  }
  if (id === "custom")
    return {
      ...d,
      board: [],
      extras: [{ desc: "ZZ insert", cost: 2, per: "unit", markup: true }],
    } as unknown as BaseInputs;
  // A roll has no price of its own until one is typed.
  if (id === "roll") return { ...d, cost: 2 } as BaseInputs;
  return { ...d, msfOverride: 100 } as BaseInputs;
};

describe("a gross profit for one price break", () => {
  for (const id of Object.keys(QUOTE_ENGINES) as Array<QuoteTypeId>) {
    it(`${id}: sets that break's price and leaves the others as they were`, () => {
      const inputs = inputsOf(id);
      const before = runQuote(id, inputs, ctx);
      const [first, ...rest] = before.result.columns;
      expect(first?.costPerPc).toBeGreaterThan(0);
      const after = runQuote(id, { ...inputs, gpByCol: { [first!.key]: 60 } }, ctx);
      const [changed, ...same] = after.result.columns;
      expect(changed?.gpPct).toBeCloseTo(60, 9);
      expect(changed?.costPerPc).toBe(first?.costPerPc);
      expect(changed!.pricePerPc).toBeGreaterThan(first!.pricePerPc);
      expect(same).toEqual(rest);
      // The quote's own gross profit, typed on the break, gives the price it had.
      const own = runQuote(id, { ...inputs, gpByCol: { [first!.key]: first!.gpPct } }, ctx);
      expect(own.result.columns[0]?.pricePerPc).toBeCloseTo(first!.pricePerPc, 9);
    });

    it(`${id}: a quote saved without any reads back as it was saved`, () => {
      const engine = quoteEngine(id);
      const saved = engine.normalize(inputsOf(id), ctx);
      const { gpByCol, ...old } = saved;
      expect(gpByCol ?? {}).toEqual({});
      expect(engine.normalize(old, ctx)).toEqual(saved);
      const set = engine.normalize({ ...old, gpByCol: { q500: 120, x: "no" } }, ctx);
      expect(set.gpByCol).toEqual({ q500: 95 });
    });
  }
});
