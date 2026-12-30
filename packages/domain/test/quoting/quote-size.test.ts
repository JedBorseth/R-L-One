import { describe, expect, it } from "vitest";
import type { QuoteTypeId } from "../../src/Quote.ts";
import { makeQuotingContext, missingQuoteSize, quoteEngine } from "../../src/quoting/index.ts";

/** The sizes a quote cannot go out without (docs/quoting.md, "Sizes a quote needs"). */

const ctx = makeQuotingContext({ settings: {}, rates: {}, books: [] }, "2026-12-01");
const missing = (type: QuoteTypeId, patch: Record<string, unknown>) =>
  missingQuoteSize(type, { ...quoteEngine(type).defaults(ctx), ...patch });

describe("missingQuoteSize", () => {
  it("names the size each type is missing", () => {
    const box = { L: 12, W: 10, D: 8 };
    expect([
      missing("slotted", { ...box, L: 0 }),
      missing("partition", { metric: false, L: 12, W: 0, H: 8 }),
      missing("partition", { metric: true, mmL: 300, mmW: 200, mmH: 0 }),
      missing("sheeter", { sheetW: 0, sheetL: 0 }),
      missing("roll", { rollW: 48, lengthFt: 0 }),
      missing("lamination", { ...box, D: 0 }),
      missing("lamination", { ...box, sizeBy: "blank", blankW: 30, blankL: 0 }),
      missing("custom_lamination", { blankW: 0, blankL: 40 }),
      missing("custom", { style: "RSC", dims: { L: 12, W: 10, D: 0 } }),
    ]).toEqual([
      "The box has no length",
      "The partition has no width",
      "The partition has no height",
      "The sheet has no width and length",
      "The roll has no length",
      "The box has no depth",
      "The blank has no length",
      "The blank has no width",
      "The box has no depth",
    ]);
  });

  it("asks for nothing a job can do without", () => {
    expect(missing("kitting", {})).toBeNull();
    // A pad has no height, a display or a repair no box size.
    expect(missing("partition", { cellType: "Pad", metric: false, L: 12, W: 9, H: 0 })).toBeNull();
    expect(missing("custom", { style: "Display", dims: { L: 0, W: 0, D: 0 } })).toBeNull();
  });
});
