import { describe, expect, it } from "vitest";
import type {
  BoardSpec,
  CustomBoard,
  IsoDate,
  PriceBook,
  PriceBookBody,
  QuoteTypeId,
} from "../../src/index.ts";
import {
  boardLadder,
  boardMaterialName,
  boardOrderBreaks,
  bookListsBoard,
  ectOfGradeKey,
  isBoardMaterial,
  normalizeBoardSpec,
  normalizeCustomBoard,
  QUOTE_ENGINES,
  runQuote,
  withQuotedBoard,
} from "../../src/quoting/index.ts";
import type { CalcResult } from "../../src/quoting/types.ts";
import { boardSpec, contextWith, near, priceBook, priceGrade } from "./support.ts";

/**
 * A board the price books don't list, typed on the quote (docs/quoting.md, "A board that isn't
 * listed"), and a quoted price added to a supplier's book. Made-up ZZ books and round prices.
 */

const body = (over: Partial<PriceBookBody> = {}) =>
  priceBook({
    tiers: [{ key: "t1", label: "Any", minMsf: 0 }],
    grades: [priceGrade([100], { flutes: ["B", "C"] })],
    adders: [{ id: "w", label: "ZZ white", on: "white", perMSF: 10 }],
    ...over,
  }).body;
const book = (b: PriceBookBody) =>
  priceBook(b, { code: "ZZA", name: "ZZ Board A", supplierCode: "ZZMILL" });

const ctxOf = (books: ReadonlyArray<PriceBook>, settings = {}) =>
  contextWith({ settings, books }, "2026-12-17");
const ctx = ctxOf([book(body())]);

const custom = (over: Partial<CustomBoard> = {}): CustomBoard => ({
  perMSF: 238,
  supplierCode: "ZZMILL" as NonNullable<CustomBoard["supplierCode"]>,
  supplierName: "ZZ Board Co",
  ...over,
});
/** 93 ECT BC, in no book. */
const unlisted = boardSpec({ wall: "DW", flute: "BC", grade: "ECT93" });
const typed = (over: Partial<CustomBoard> = {}): BoardSpec => ({
  ...unlisted,
  custom: custom(over),
});

/** Every quote type that prices corrugated board, with its boards set to `board`. */
const BOARD_TYPES: ReadonlyArray<QuoteTypeId> = [
  "slotted",
  "pad",
  "tray",
  "wrap",
  "specialty",
  "diecut",
  "partition",
  "lamination",
  "custom",
];
const inputsOn = (type: QuoteTypeId, board: BoardSpec, over: object = {}): unknown => {
  const d: Record<string, object> = JSON.parse(JSON.stringify(QUOTE_ENGINES[type].defaults(ctx)));
  const piece = (key: string) => ({ ...d[key], board, ...over });
  if (type === "lamination") return { ...d, outer: piece("outer"), inner: piece("inner") };
  if (type === "custom")
    return {
      ...d,
      board: [{ desc: "ZZ", sheetW: 40, sheetL: 60, outs: 1, piecesPerUnit: 1, board, ...over }],
    };
  return { ...d, board, ...(type === "partition" ? { material: "board" } : {}), ...over };
};

const prices = (r: CalcResult) => r.columns.map((c) => c.pricePerPc);

describe("a board typed on the quote", () => {
  it("prices at what was typed, whatever the order size, with no set-up or next tier", () => {
    const r = ctx.board.resolve(typed(), 3);
    expect(r).toMatchObject({
      ok: true,
      custom: true,
      bookCode: null,
      supplier: "ZZ Board Co",
      currency: "CAD",
      perMSF: 238,
      perMSFCAD: 238,
      setupCharge: 0,
      nextTier: null,
      warnings: [],
      label: "ZZ Board Co, custom board, price typed: $238.00/MSF",
    });
    expect(ctx.board.resolve(typed(), 500).perMSFCAD).toBe(238);
  });

  it("converts a US$ price at the buying rate", () => {
    const usd = typed({ perMSF: 100, currency: "USD" });
    expect(ctxOf([], { fxUSDCAD: 1.4 }).board.resolve(usd, 1)).toMatchObject({
      perMSF: 100,
      ...near({ perMSFCAD: 140 }),
    });
  });

  it("is named without its price or supplier, so the customer's copy shows just the board", () => {
    expect(ctx.board.label(typed())).toBe("BC flute 93 ECT DW");
    const copy = JSON.stringify(runQuote("slotted", inputsOn("slotted", typed()), ctx).description);
    expect(copy).toContain("93 ECT");
    expect(copy).not.toMatch(/ZZ Board Co|238|custom board/);
  });

  it("warns once the price has run out, and still prices", () => {
    const until = (d: string) =>
      ctx.board.resolve(typed({ goodUntil: d as IsoDate }), 1).warnings.join();
    expect(until("2026-12-17")).toBe("");
    expect(until("2027-01-16")).toBe("");
    expect(until("2026-12-16")).toContain("good until 2026-12-16 and has run out");
    const out = inputsOn("slotted", typed({ goodUntil: "2026-12-16" as IsoDate }));
    const { warnings, columns } = runQuote("slotted", out, ctx).result;
    expect(warnings.join()).toContain("has run out");
    expect(columns[0]?.unpriced).toBeUndefined();
    expect(columns[0]?.pricePerPc).toBeGreaterThan(0);
  });

  it.each(BOARD_TYPES)("prices and is kept by %s quotes, like a book at the same price", (type) => {
    // The same board at the same price from a book with one price and nothing on top.
    const listed = ctxOf([
      book(
        body({
          grades: [priceGrade([238], { key: "ECT93", label: "ZZ 93", wall: "DW", flutes: ["BC"] })],
        }),
      ),
    ]);
    const a = runQuote(type, inputsOn(type, typed()), ctx);
    const b = runQuote(type, inputsOn(type, unlisted), listed);
    expect(a.result.columns.length).toBeGreaterThan(0);
    expect(prices(a.result)).toEqual(prices(b.result));
    expect(a.result.columns.some((c) => c.unpriced !== undefined)).toBe(false);
    expect(a.result.warnings.join()).not.toMatch(/board price/i);
    expect(JSON.stringify(a.result.summary)).toContain("custom board, price typed");
    // Saved and opened again: the same inputs and the same figures.
    const stored = JSON.parse(JSON.stringify(a.inputs)) as unknown;
    expect(JSON.stringify(stored)).toContain('"perMSF":238');
    const again = runQuote(type, stored, ctx);
    expect(again.inputs).toEqual(a.inputs);
    expect(again.result).toEqual(a.result);
  });

  it.each(["slotted", "partition", "lamination", "custom"] as const)(
    "replaces an older typed $/MSF on %s quotes",
    (type) => {
      const a = runQuote(type, inputsOn(type, typed(), { msfOverride: 999 }), ctx).result;
      const b = runQuote(type, inputsOn(type, typed()), ctx).result;
      expect(prices(a)).toEqual(prices(b));
    },
  );

  it("drops a stored price that can't be used, so the board reads as unlisted", () => {
    expect(normalizeCustomBoard({ perMSF: 0, supplierName: "ZZ" })).toBeNull();
    expect(normalizeCustomBoard("ZZ")).toBeNull();
    expect(
      normalizeBoardSpec({ grade: "ECT93", wall: "DW", custom: { perMSF: -1 } }),
    ).not.toHaveProperty("custom");
  });

  it("is compared with what each supplier's book charges, not with itself", () => {
    const spec = boardSpec({ custom: custom({ perMSF: 150 }) });
    const ladder = boardLadder(ctx.board, spec, [5]);
    expect(ladder.books[0]?.steps[0]?.perMSFCAD).toBe(100);
    const breaks = boardOrderBreaks(ctx.board, spec, { msf: 5, lines: [] });
    expect(breaks).toMatchObject({ quotedBook: null, ...near({ quotedCost: 750 }) });
    expect(breaks.suppliers[0]).toMatchObject({ quoted: false, now: { cost: 500 } });
    // A board no book lists.
    expect(boardLadder(ctx.board, typed(), [5]).books[0]?.ok).toBe(false);
  });
});

describe("a board added to the list", () => {
  const input = {
    ect: 93,
    wall: "DW",
    flute: "BC",
    liner: "kraft",
    supplierCode: "ZZMILL" as never,
    perMSF: 238,
  } as const;

  it("is named as the board list names grades, and read back as the same board", () => {
    expect(boardMaterialName(input)).toBe("ECT 93 BC");
    const white = { ...input, wall: "SW", flute: "B", liner: "white" } as const;
    expect(boardMaterialName(white)).toBe("ECT 93 B White");
    for (const b of [input, white, { ...white, liner: "coated" } as const])
      expect(isBoardMaterial(b, boardMaterialName(b), null)).toBe(true);
    expect(isBoardMaterial(input, "93ECT BC kraft", null)).toBe(true);
    expect(isBoardMaterial(input, "ECT 93", "BC")).toBe(true);
    expect(isBoardMaterial(input, "ECT 93 BC White", null)).toBe(false);
    expect(isBoardMaterial(input, "ECT 93 BC WRA", null)).toBe(false);
    expect(isBoardMaterial(input, "ECT 93", null)).toBe(false);
    expect(ectOfGradeKey("ECT93")).toBe(93);
    expect(ectOfGradeKey("200#")).toBeNull();
    expect(ectOfGradeKey("ECT123456")).toBeNull();
  });

  it("charges the quoted price and nothing book-wide, but still the upgrades picked", () => {
    const heavy = body({
      tiers: [
        { key: "t1", label: "Small", minMsf: 5 },
        { key: "t2", label: "Big", minMsf: 20 },
      ],
      grades: [],
      adders: [
        { id: "w", label: "ZZ white", on: "white", perMSF: 10 },
        { id: "wra", label: "ZZ WRA", on: "wra", perMSF: 5 },
      ],
      surcharges: [{ id: "s", label: "ZZ", pct: 20 }],
      sizeAdders: [{ label: "ZZ small", dim: "width", under: 30, SW: 7, DW: 7 }],
      setup: [{ label: "ZZ set-up", amount: 50 }],
    });
    for (const liner of ["kraft", "white", "coated"] as const) {
      const b = book(withQuotedBoard(heavy, { ...input, liner }));
      expect(bookListsBoard(b, { ...input, liner })).toBe(true);
      const spec: BoardSpec = { ...unlisted, liner, sheetW: 20, sheetL: 20 };
      const r = ctxOf([b]).board.resolve(spec, 1);
      expect(r).toMatchObject({ ok: true, perMSFCAD: 238, setupCharge: 0, warnings: [] });
      expect(ctxOf([b]).board.resolve({ ...spec, upgrades: { wra: true } }, 1).perMSFCAD).toBe(243);
      // It is sold in its own liner only.
      const other = liner === "white" ? "coated" : "white";
      expect(ctxOf([b]).board.resolve({ ...spec, liner: other }, 1).ok).toBe(false);
    }
  });

  it("leaves every other board in the book at its price", () => {
    const before = book(body());
    const after = book(withQuotedBoard(before.body, { ...input, liner: "white" }));
    for (const liner of ["kraft", "white", "coated"] as const) {
      const spec = boardSpec({ liner });
      expect(ctxOf([after]).board.resolve(spec, 5)).toEqual(ctxOf([before]).board.resolve(spec, 5));
    }
    expect(bookListsBoard(before, input)).toBe(false);
  });

  it("warns when its good-until date has passed", () => {
    const b = book(withQuotedBoard(body(), { ...input, goodUntil: "2026-12-01" as IsoDate }));
    expect(ctxOf([b]).board.resolve(unlisted, 5).warnings.join()).toContain(
      "was good until 2026-12-01 and has run out",
    );
  });
});
