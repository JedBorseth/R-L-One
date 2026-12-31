import { describe, expect, it } from "vitest";
import { makeQuotingContext, quoteEngine } from "../../src/quoting/index.ts";
import { isNamelessStep, saysChipboardButCorrugated } from "../../src/quoting/quote-doubts.ts";

const ctx = makeQuotingContext({ settings: {}, rates: {}, books: [] }, "2026-12-01");

describe("a quote whose title and board disagree", () => {
  const box = quoteEngine("slotted").defaults(ctx);
  const withFlute = { ...box, board: { ...(box as { board?: object }).board, flute: "C" } };

  it("flags chipboard in the title over a corrugated board, and nothing else", () => {
    expect(saysChipboardButCorrugated("ZZ pads 40pt Chipboard", "slotted", withFlute)).toBe(true);
    expect(saysChipboardButCorrugated("ZZ partition, 24 PT", "slotted", withFlute)).toBe(true);
    expect(saysChipboardButCorrugated("ZZ carton 32 ECT", "slotted", withFlute)).toBe(false);
    // A sheeter quote is cut from the roll itself.
    const sheeter = quoteEngine("sheeter").defaults(ctx);
    expect(saysChipboardButCorrugated("ZZ 40pt chipboard sheets", "sheeter", sheeter)).toBe(false);
  });

  it("knows a step nobody named", () => {
    expect(["Step 2", "Step 2 glue", "Glue"].map(isNamelessStep)).toEqual([true, false, false]);
  });
});
