import { describe, expect, it } from "vitest";
import type { BoardSpec } from "../../src/Quote.ts";
import { defaultBoardSpec } from "../../src/quoting/board.ts";
import {
  type CustomBoardLine,
  type CustomInputs,
  makeQuotingContext,
  newCustomBoardLine,
  QUOTE_ENGINES,
  runQuote,
} from "../../src/quoting/index.ts";
import {
  gradeLiner,
  parseStockGrade,
  stockBoardMatches,
  stockGradeKey,
} from "../../src/quoting/stock-grades.ts";
import {
  boardHasUpgrades,
  boxStockPieces,
  partitionStockPieces,
  rankStockSheets,
  stockBoardText,
  stockSheetFit,
  stockSheetOnBox,
  stockSheetOnLine,
  stockSheetOnPartition,
} from "../../src/quoting/stock-sheets.ts";
import { boxDefaults, defaultBoxesRates } from "../../src/quoting/types/boxes.ts";
import { defaultPartitionRates, partitionEngine } from "../../src/quoting/types/partition.ts";
import type { QuotingContext } from "../../src/quoting/types.ts";

/**
 * Stock sheets on quotes (rl-erp round 21). The sizes and expectations follow rl-erp's smoke
 * test (quote-styles.spec.mjs, "stock sheets"), worked by hand below.
 */

const kraftC: BoardSpec = defaultBoardSpec("SW"); // ECT32, C flute, kraft

describe("gradeLiner", () => {
  it("reads white and coated from any word of the grade, else kraft", () => {
    expect(gradeLiner("ECT 32 C")).toBe("kraft");
    expect(gradeLiner("ECT 32 B White")).toBe("white");
    expect(gradeLiner("ECT40 C KW")).toBe("white");
    expect(gradeLiner("ECT 32 C White WRA")).toBe("white");
    expect(gradeLiner("200# C/W")).toBe("white");
    expect(gradeLiner("ECT 44 C Coated")).toBe("coated");
  });
});

describe("parseStockGrade", () => {
  it("reads grade, flute, wall and liner from RL One's grade text", () => {
    expect(parseStockGrade("ECT 32 C")).toEqual({
      grade: "ECT32",
      flute: "C",
      wall: "SW",
      liner: "kraft",
    });
    expect(parseStockGrade("ECT32 B White")).toMatchObject({ grade: "ECT32", liner: "white" });
    expect(parseStockGrade("ECT 32 B W")).toMatchObject({ flute: "B", liner: "white" });
    expect(parseStockGrade("ECT40 C KW")).toMatchObject({ grade: "ECT40", liner: "white" });
    expect(parseStockGrade("ECT 23 E KRAFT")).toMatchObject({ flute: "E", liner: "kraft" });
    expect(parseStockGrade("ECT 48 BC")).toMatchObject({ flute: "BC", wall: "DW" });
    expect(parseStockGrade("200# C")).toMatchObject({ grade: "200#", flute: "C" });
    expect(parseStockGrade("32ECT C")).toMatchObject({ grade: "ECT32" });
  });

  it("takes the material's flute when it has one", () => {
    expect(parseStockGrade("ECT 32", "C")).toMatchObject({ flute: "C", wall: "SW" });
    expect(parseStockGrade("ECT 32")).toMatchObject({ flute: null, wall: null });
  });

  it("leaves out special board and non-corrugated grades", () => {
    expect(parseStockGrade("ECT 44 C WRA")).toBeNull();
    expect(parseStockGrade("40pt Chipboard")).toBeNull();
    expect(parseStockGrade("ECT Trim")).toBeNull();
    expect(parseStockGrade("ECT 32 B C")).toBeNull();
  });
});

describe("parseStockGrade on hex", () => {
  it("reads the thickness and liner, whatever flute the material names", () => {
    expect(parseStockGrade("HEX 1.0 Kraft", "HC")).toEqual({
      grade: "HEX1",
      flute: "HC",
      wall: "SW",
      liner: "kraft",
    });
    expect(parseStockGrade("HEX 0.625 KRAFT")).toMatchObject({ grade: "HEX0.625", flute: "HC" });
    expect(parseStockGrade("HEX 2.0 White")).toMatchObject({ grade: "HEX2", liner: "white" });
    // No thickness, or a word it does not know, is special board.
    expect(parseStockGrade("HEX KRAFT")).toBeNull();
    expect(parseStockGrade("HEX 0 KRAFT")).toBeNull();
    expect(parseStockGrade("HEX 1.0 WRA")).toBeNull();
  });
});

describe("stockBoardMatches", () => {
  const stock = (text: string, flute: string | null = null) => {
    const g = parseStockGrade(text, flute);
    if (!g) throw new Error(text);
    return g;
  };
  it("matches grade, flute, wall and liner", () => {
    expect(stockBoardMatches(kraftC, stock("ECT 32 C"))).toBe(true);
    expect(stockBoardMatches(kraftC, stock("ECT 32 B"))).toBe(false);
    expect(stockBoardMatches(kraftC, stock("ECT 44 C"))).toBe(false);
    expect(stockBoardMatches(kraftC, stock("ECT 32 C White"))).toBe(false);
    expect(stockBoardMatches({ ...kraftC, liner: "white" }, stock("ECT 32 C W"))).toBe(true);
    expect(stockBoardMatches(defaultBoardSpec("DW"), stock("ECT 48 BC"))).toBe(true);
  });
  it("skips the flute when either side has none", () => {
    expect(stockBoardMatches(kraftC, stock("ECT 32"))).toBe(true);
    expect(stockBoardMatches({ ...kraftC, flute: null }, stock("ECT 32 B"))).toBe(true);
    // ... but a double-wall flute is still double wall.
    expect(stockBoardMatches({ ...kraftC, flute: null }, stock("ECT 32 BC"))).toBe(false);
  });
  it("reads the quote's grade key in any spelling", () => {
    expect(stockGradeKey("ECT 32")).toBe("ECT32");
    expect(stockGradeKey("200#")).toBe("200#");
    expect(stockGradeKey("NT")).toBe("NT");
  });
});

describe("boardHasUpgrades and the card heading", () => {
  it("flags upgrades and extras", () => {
    expect(boardHasUpgrades(kraftC)).toBe(false);
    expect(boardHasUpgrades({ ...kraftC, upgrades: { medium33: true } })).toBe(true);
    expect(boardHasUpgrades({ ...kraftC, upgrades: { nonskid: false } })).toBe(false);
    expect(boardHasUpgrades({ ...kraftC, extras: ["x1"] })).toBe(true);
  });
  it("names the board", () => {
    expect(stockBoardText(kraftC)).toBe("32 ECT C flute kraft");
    expect(stockBoardText(defaultBoardSpec("DW"))).toBe("48 ECT DW BC flute kraft");
  });
});

describe("stockSheetFit", () => {
  it("keeps a slotted blank's direction", () => {
    // 13.5 × 44 blank on 42.25 × 51.5: 3 across × 1 down = 3 up; trim 1 − 3·594 / 2175.875 = 18.1%.
    const a = stockSheetFit(42.25, 51.5, [{ w: 13.5, l: 44 }], false);
    expect(a.up).toBe(3);
    expect(a.fits).toBe(true);
    expect(a.trimPct).toBeCloseTo(18.1, 1);
    // On 48 × 96: 3 × 2 = 6 up, trim 1 − 6·594 / 4608 = 22.7%.
    const b = stockSheetFit(48, 96, [{ w: 13.5, l: 44 }], false);
    expect(b.up).toBe(6);
    expect(b.trimPct).toBeCloseTo(22.66, 1);
    // Allowed to turn it would be 1 across (48 / 44) × 7 down (96 / 13.5) = 7.
    expect(stockSheetFit(48, 96, [{ w: 13.5, l: 44 }], true).up).toBe(7);
  });

  it("turns pads the better way", () => {
    // 10 × 30 on 40 × 60: as typed 4 × 2 = 8, turned 1 × 6 = 6: 8.
    expect(stockSheetFit(40, 60, [{ w: 10, l: 30 }], true).up).toBe(8);
    // 30 × 10 on 40 × 60: as typed 1 × 6 = 6, turned 4 × 2 = 8: 8.
    expect(stockSheetFit(40, 60, [{ w: 30, l: 10 }], true).up).toBe(8);
    expect(stockSheetFit(40, 60, [{ w: 30, l: 10 }], false).up).toBe(6);
  });

  it("weights the trim by pieces per unit", () => {
    // 40 × 60 sheet (2400 in²). Long 6 × 20, 2 per unit:
    //   as typed 40/6 = 6 × 60/20 = 3 → 18; turned 40/20 = 2 × 60/6 = 10 → 20. Trim 1 − 20·120/2400 = 0%.
    // Short 6 × 14, 4 per unit: as typed 6 × 4 = 24; turned 2 × 10 = 20 → 24. Trim 1 − 24·84/2400 = 16%.
    const f = stockSheetFit(
      40,
      60,
      [
        { label: "Long", w: 6, l: 20, n: 2 },
        { label: "Short", w: 6, l: 14, n: 4 },
      ],
      true,
    );
    expect(f.per.map((p) => [p.label, p.up])).toEqual([
      ["Long", 20],
      ["Short", 24],
    ]);
    expect(f.up).toBeNull();
    // (0 × 2 + 16 × 4) / 6 = 10.67%.
    expect(f.trimPct).toBeCloseTo(10.667, 2);
  });

  it("does not fit a piece bigger than the sheet", () => {
    const f = stockSheetFit(20, 20, [{ w: 30, l: 10 }], false);
    expect(f.fits).toBe(false);
    expect(f.up).toBe(0);
    expect(f.trimPct).toBe(100);
    expect(stockSheetFit(20, 20, [], false).fits).toBe(false);
  });
});

describe("rankStockSheets", () => {
  it("puts sheets that fit first, then least trim, then most on hand", () => {
    const sheets = [
      { id: "a", sheetW: 48, sheetL: 96, onHand: 10 },
      { id: "b", sheetW: 42.25, sheetL: 51.5, onHand: 10 },
      { id: "c", sheetW: 12, sheetL: 30, onHand: 999 },
      { id: "d", sheetW: 42.25, sheetL: 51.5, onHand: 50 },
    ];
    const ranked = rankStockSheets(sheets, [{ w: 13.5, l: 44 }], false);
    expect(ranked.map((s) => s.id)).toEqual(["d", "b", "a", "c"]);
    expect(ranked[3]?.fit.fits).toBe(false);
  });
});

describe("the quote types", () => {
  const R = defaultBoxesRates();

  it("box quotes lay the blank; pads and die cut turn", () => {
    const pad = boxDefaults("pad");
    expect(boxStockPieces(pad, R)).toEqual({ pieces: [{ w: 11, l: 11 }], rotate: true });
    expect(boxStockPieces(boxDefaults("diecut"), R).rotate).toBe(true);
    expect(boxStockPieces(boxDefaults("slotted"), R).rotate).toBe(false);
  });

  it("Use on a pad cuts from that stock sheet", () => {
    const next = stockSheetOnBox(
      { ...boxDefaults("pad"), padSheet: { mode: "custom", stockW: 48, stockL: 80 } },
      { sheetW: 40, sheetL: 60 },
      R,
    );
    expect(next?.padSheet).toEqual({ mode: "stock", stockW: 40, stockL: 60 });
  });

  it("Use on a slotted box orders that sheet at its number up", () => {
    const slotted = boxDefaults("slotted");
    const { pieces } = boxStockPieces(slotted, R);
    const blank = pieces[0]!;
    const next = stockSheetOnBox(slotted, { sheetW: 60, sheetL: 100 }, R);
    const up = Math.floor(60 / blank.w) * Math.floor(100 / blank.l);
    expect(up).toBeGreaterThan(0);
    expect(next?.orderSheets[0]).toMatchObject({ auto: false, sheetW: 60, sheetL: 100, up });
    // A sheet the blank doesn't fit on changes nothing.
    expect(stockSheetOnBox(slotted, { sheetW: 5, sheetL: 5 }, R)).toBeNull();
  });

  it("a box on a stock sheet keeps its number up right, and its item takes the sheet", () => {
    const ctx = makeQuotingContext({ settings: {}, rates: {}, books: [] }, "2026-12-29");
    const used = stockSheetOnBox(boxDefaults("slotted"), { sheetW: 48, sheetL: 96 }, R)!;
    // Priced by hand: there are no books here.
    const { result, inputs } = runQuote("slotted", { ...used, msfOverride: 100 }, ctx);
    const col = result.columns[0]!;
    // 12 × 9 × 13: a 22.5625 × 44.21875 blank, 2 across and 2 along.
    expect(col.orderSheets[0]).toMatchObject({ sheetW: 48, sheetL: 96, up: 4 });
    const spec = QUOTE_ENGINES.slotted.toSpec(inputs as never, col, ctx);
    expect(spec.stockSheet).toEqual({ w: 48, l: 96 });
    expect(spec.orderedSheet).toMatchObject({ custom: false });
    // Depth 3 is a 12.5625 wide blank, 3 across; depth 60 doesn't fit.
    const sized = (D: number) => runQuote("slotted", { ...used, D, msfOverride: 100 }, ctx).result;
    expect(sized(3).columns[0]?.orderSheets[0]?.up).toBe(6);
    expect(sized(60).warnings.join(" ")).toContain("doesn't fit on the 48 × 96 stock sheet");
    // A size typed by hand keeps its typed number up and is no stock sheet.
    const { stock: _was, ...typed } = used.orderSheets[0]!;
    const byHand = runQuote("slotted", { ...used, orderSheets: [{ ...typed, up: 2 }] }, ctx);
    expect(byHand.result.columns[0]?.orderSheets[0]?.up).toBe(2);
    expect(
      QUOTE_ENGINES.slotted.toSpec(byHand.inputs as never, byHand.result.columns[0]!, ctx)
        .stockSheet,
    ).toBeUndefined();
  });

  it("a custom quote's corrugated line cut from stock gives its item the sheet", () => {
    const ctx = makeQuotingContext({ settings: {}, rates: {}, books: [] }, "2026-12-29");
    const line = { ...newCustomBoardLine("ZZ box"), board: kraftC, msfOverride: 100 };
    const specOf = (board: CustomBoardLine) => {
      const raw = { ...(QUOTE_ENGINES.custom.defaults(ctx) as CustomInputs), board: [board] };
      const { result, inputs } = runQuote("custom", raw, ctx);
      return QUOTE_ENGINES.custom.toSpec(inputs as never, result.columns[0]!, ctx);
    };
    const used = stockSheetOnLine(line, { sheetW: 48, sheetL: 96 }, null, true);
    expect(specOf(used).stockSheet).toEqual({ w: 48, l: 96 });
    expect(specOf({ ...line, sheetW: 48, sheetL: 96 }).stockSheet).toBeUndefined();
  });

  it("partitions give long and short pieces, and Use sets the stock sheet", () => {
    const ctx = { savedRates: () => undefined } as unknown as QuotingContext;
    const inputs = { ...partitionEngine.defaults(ctx), material: "board" as const };
    const pieces = partitionStockPieces(inputs, defaultPartitionRates());
    expect(pieces.map((p) => p.label)).toEqual(["Long", "Short"]);
    expect(pieces.every((p) => (p.n ?? 0) > 0)).toBe(true);
    const next = stockSheetOnPartition(
      { ...inputs, sheet: { ...inputs.sheet, mode: "custom" } },
      { sheetW: 38.5, sheetL: 60.25 },
    );
    expect(next.sheet).toMatchObject({ mode: "stock", stockW: 38.5, stockL: 60.25 });
  });
});
