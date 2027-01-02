import { describe, expect, it } from "vitest";
import type { QuoteTypeId } from "../../src/Quote.ts";
import { quoteBoards, quoteEngine, runQuote } from "../../src/quoting/index.ts";
import { boardSpec, contextWith, near, priceBook, priceGrade, qty } from "./support.ts";

/** Quotes of several boards: the tips and the supplier panel read each one (made-up book). */

const ctx = contextWith({
  settings: { nearBreakPct: 20 },
  books: [
    priceBook({
      tiers: [
        { key: "a", label: "small", minMsf: 0 },
        { key: "b", label: "large", minMsf: 10 },
      ],
      grades: [priceGrade([120, 80], { flutes: ["B", "C", "E"], top: "35" })],
    }),
  ],
});
const board = boardSpec();

// biome-ignore lint/suspicious/noExplicitAny: reads into each type's own inputs.
type AnyInputs = any;
const job = (type: QuoteTypeId, pieces: number): AnyInputs => {
  const d = quoteEngine(type).defaults(ctx) as AnyInputs;
  const columns = qty(pieces);
  if (type === "lamination")
    return {
      ...d,
      columns,
      L: 12,
      W: 10,
      D: 8,
      outer: { ...d.outer, board },
      inner: { ...d.inner, board },
    };
  if (type === "custom_lamination")
    return {
      ...d,
      columns,
      blankW: 24,
      blankL: 36,
      layers: d.layers.map((l: AnyInputs) => ({ ...l, board })),
    };
  return {
    ...d,
    columns,
    wastePct: 0,
    board: [{ ...d.board[0], sheetW: 24, sheetL: 36, outs: 1, board }],
  };
};
const TYPES = ["lamination", "custom_lamination", "custom"] as const;

describe("near a price break, on the types with several boards", () => {
  it.each(TYPES)(
    "offers a quantity that does reach the next price, at the price the quote would have: %s",
    (type) => {
      // The largest quantity still under the 10 MSF price: the next one up is the tip.
      const msfAt = (pieces: number) => {
        const r = runQuote(type, job(type, pieces), ctx);
        const b = quoteBoards(type, r.inputs)[0]!;
        return b.columnOf(r.result.columns[0]!).msf ?? 0;
      };
      let most = 100;
      while (msfAt(most) < 9) most += 20;
      expect(msfAt(most)).toBeLessThan(10);
      const { result } = runQuote(type, job(type, most), ctx);
      const tip = result.nearBreaks[0]!;
      expect(tip).toBeDefined();
      expect(msfAt(tip.qty)).toBeGreaterThanOrEqual(10);
      expect(tip.pricePerPc).toBeLessThan(result.columns[0]!.pricePerPc);
      expect(tip.pricePerPc).toBeCloseTo(
        runQuote(type, job(type, tip.qty), ctx).result.columns[0]!.pricePerPc,
        8,
      );
    },
  );

  it("offers nothing far from a break, or where the board's price is typed", () => {
    expect(runQuote("custom", job("custom", 500), ctx).result.nearBreaks).toEqual([]);
    const near = job("custom", 1550);
    expect(runQuote("custom", near, ctx).result.nearBreaks).toHaveLength(1);
    const typed = { ...near, board: [{ ...near.board[0], msfOverride: 50 }] };
    expect(runQuote("custom", typed, ctx).result.nearBreaks).toEqual([]);
  });
});

describe("quoteBoards", () => {
  it("changes the one board asked for", () => {
    const I = job("lamination", 1000);
    const inner = quoteBoards("lamination", I).find((b) => b.key === "inner")!;
    const next = inner.withBoard({ ...board, supplier: "zz" }) as AnyInputs;
    expect(next.inner.board.supplier).toBe("zz");
    expect(next.outer).toEqual(I.outer);
  });
});
