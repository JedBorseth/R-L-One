import { describe, expect, it } from "vitest";
import type { BoardSpec } from "../../src/index.ts";
import {
  boardFromStockSheet,
  type CustomInputs,
  hexBoardSpec,
  hexGradesOf,
  makeQuotingContext,
  newCustomBoardLine,
  QUOTE_ENGINES,
  runQuote,
  stockBoardMatches,
  stockBoardText,
  stockSheetOnLine,
} from "../../src/quoting/index.ts";

/**
 * Hex (honeycomb) board on quotes (docs/quoting.md, "Hex board"): priced at what the stock sheet
 * it is cut from cost. Made-up sheets and round costs.
 */

const ctx = makeQuotingContext({ settings: {}, rates: {}, books: [] }, "2026-12-29");
const hex1 = hexBoardSpec("HEX1");
/** 48 × 96 is 32 sq ft: $16 a sheet is $500/MSF. */
const sheet = { sheetW: 48, sheetL: 96, partNo: "ZZ-HEX1", unitCost: 16 };

const pad = (board: BoardSpec, over: object = {}) => ({
  ...(QUOTE_ENGINES.pad.defaults(ctx) as object),
  L: 24,
  W: 16,
  board,
  padSheet: { mode: "stock", stockW: 48, stockL: 96 },
  ...over,
});

describe("hex board", () => {
  it("is named by its thickness, not a flute", () => {
    expect(ctx.board.label(hex1)).toBe('1" hex');
    expect(stockBoardText(hex1)).toBe('1" hex kraft');
  });

  it("matches only stock of its own thickness and liner", () => {
    const [half, one, white] = hexGradesOf([
      { grade: "HEX 1.0 White", fluteCode: "HC" },
      { grade: "HEX 1.0 Kraft", fluteCode: "HC" },
      { grade: "ECT 32 C", fluteCode: "C" },
      { grade: "HEX 0.5 KRAFT", fluteCode: "HC" },
    ]);
    expect([half?.grade, one?.grade, white?.liner]).toEqual(["HEX0.5", "HEX1", "white"]);
    const stock = (grade: string) => ({ grade, flute: "HC", wall: "SW", liner: "kraft" }) as const;
    expect(stockBoardMatches(hex1, stock("HEX1"))).toBe(true);
    expect(stockBoardMatches(hex1, stock("HEX0.5"))).toBe(false);
  });

  it("takes the chosen sheet's cost per MSF, and drops it when the sheet has none", () => {
    const board = boardFromStockSheet(hex1, sheet);
    expect(board.custom).toEqual({ perMSF: 500, supplierName: "", stockPartNo: "ZZ-HEX1" });
    expect(ctx.board.resolve(board, 1)).toMatchObject({
      ok: true,
      perMSFCAD: 500,
      stockPartNo: "ZZ-HEX1",
    });
    expect(boardFromStockSheet(board, { ...sheet, unitCost: null }).custom).toBeUndefined();
    // Corrugated keeps the price books' price.
    const corrugated: BoardSpec = { ...hex1, grade: "ECT32", flute: "C" };
    expect(boardFromStockSheet(corrugated, sheet)).toBe(corrugated);
  });

  it("prices a pad on the whole sheets it takes, and stacks it at its thickness", () => {
    const { result } = runQuote(
      "pad",
      pad(boardFromStockSheet(hex1, sheet), { columns: { mode: "qty", values: [12_000] } }),
      ctx,
    );
    // 24 × 16 pads on 48 × 96: 12 up, 1,000 sheets, past the small-run rate.
    const col = result.columns[0];
    expect(col?.unpriced).toBeUndefined();
    expect(col?.values.perMSF).toBe(500);
    expect(col?.values.tier).toBe("stock sheet cost");
    expect(col?.orderSheets[0]).toMatchObject({ sheetW: 48, sheetL: 96, up: 12 });
    // 48 in of 1 in pads.
    expect(result.pallet?.load.layers).toBe(48);
  });

  it("is unpriced until a sheet is chosen or a price typed", () => {
    const { result } = runQuote("pad", pad(hex1), ctx);
    expect(result.columns.at(-1)?.unpriced).toContain("choose the stock sheet");
    const typed = runQuote("pad", pad(hex1, { msfOverride: 450 }), ctx).result;
    expect(typed.columns.at(-1)?.unpriced).toBeUndefined();
    expect(typed.columns.at(-1)?.values.perMSF).toBe(450);
  });

  it("puts a custom quote's line on the sheet, costed at the sheet's cost, for the item too", () => {
    const line = { ...newCustomBoardLine("ZZ pad"), board: hex1 };
    // 24 × 16 on 48 × 96 is 12 out; with no blank the outs typed stay.
    expect(stockSheetOnLine(line, sheet, { w: 24, l: 16 }, true).outs).toBe(12);
    const used = stockSheetOnLine({ ...line, outs: 4 }, sheet, null, true);
    expect(used).toMatchObject({ sheetW: 48, sheetL: 96, outs: 4 });
    const inputs = {
      ...(QUOTE_ENGINES.custom.defaults(ctx) as CustomInputs),
      board: [used],
    };
    const { result, inputs: read } = runQuote("custom", inputs, ctx);
    const col = result.columns[0]!;
    expect(col.values["board.0.costPerSheet"]).toBe(16);
    expect(col.values["board.0.source"]).toBe("stock");
    expect(QUOTE_ENGINES.custom.toSpec(read as never, col, ctx).stockSheet).toEqual({
      w: 48,
      l: 96,
    });
  });
});
