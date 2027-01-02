import { describe, expect, it } from "vitest";
import { firstSheetOver, type ItemOnSheets, itemOverLayout } from "../../src/ItemOverLayout.ts";
import type { QuoteTypeId } from "../../src/Quote.ts";
import {
  customOutsOnSheet,
  customSuggestBlank,
  isSheetTooSmall,
  layoutFitsText,
  makeQuotingContext,
  mostInRows,
  newlyOver,
  overLayoutDoubt,
  QUOTE_ENGINES,
} from "../../src/quoting/index.ts";

const ctx = makeQuotingContext({ settings: {}, rates: {}, books: [] }, "2026-12-29");

/** What a quote of `type`, its starting inputs changed by `patch`, says is over its layout. */
const over = (type: QuoteTypeId, patch: (d: Record<string, object>) => Record<string, unknown>) => {
  const engine = QUOTE_ENGINES[type];
  const d = engine.defaults(ctx) as unknown as Record<string, object>;
  const result = engine.calc(engine.normalize({ ...d, ...patch(d) }, ctx), ctx);
  return { result, over: (result.overLayout ?? []).map((o) => [o.key, o.typed, o.fits]) };
};

/** A 12-cell partition, 12 × 10 × 10: four whole ones on 48 × 80, or 32 long pieces. */
const partition = (sheet: Record<string, unknown>, rest: Record<string, unknown> = {}) =>
  over("partition", (d) => ({
    L: 12,
    W: 10,
    H: 10,
    material: "board",
    slotter: true,
    sheeter: false,
    sheet: { ...d.sheet, mode: "custom", stockW: 48, stockL: 80, layout: "sets", ...sheet },
    cutting: { method: "slotted", together: true, dieTrim: 0.5, dies: {}, die2Cost: 0 },
    columns: { mode: "qty", values: [1000] },
    ...rest,
  }));

describe("a number a sheet above what the layout holds", () => {
  it("is the most in rows, whichever way round, or with one block turned", () => {
    expect(mostInRows({ w: 10, l: 12 }, { w: 48, l: 80 })).toBe(32);
    expect(mostInRows({ w: 20, l: 50 }, { w: 48, l: 40 })).toBe(0);
    expect(mostInRows({ w: 20, l: 40 }, { w: 40, l: 20 })).toBe(1);
    // Six one way round; seven with one column of 20 and the rest of the width turned.
    expect(mostInRows({ w: 20, l: 28 }, { w: 48, l: 96 })).toBe(7);
    expect(mostInRows({ w: 28, l: 20 }, { w: 96, l: 48 })).toBe(7);
    // Rounded to the sixteenth, a sheet still holds the blanks it was made for.
    expect(mostInRows({ w: 10.03, l: 12 }, { w: 20, l: 12 })).toBe(2);
  });

  it("is told of whole partitions, and the sheets follow the number kept", () => {
    const auto = partition({ sets: 0 });
    expect(auto.over).toEqual([]);
    const fits = auto.result.columns[0]!.orderSheets![0]!.up;
    expect(partition({ sets: fits }).over).toEqual([]);
    const kept = partition({ sets: 40 });
    const most = kept.over[0]![2] as number;
    expect(kept.over).toEqual([["set", 40, most]]);
    expect(most).toBeGreaterThanOrEqual(fits);
    expect(kept.result.columns[0]!.orderSheets![0]).toMatchObject({ up: 40, sheetsNet: 25 });
    // The most it says it fits is a number it takes.
    expect(partition({ sets: most }).over).toEqual([]);
    expect(partition({ sets: most + 1 }).over).toHaveLength(1);
  });

  it("is told of the sheet to order, typed by hand", () => {
    const line = (up: number) => ({
      orderSheets: [{ key: "set", auto: false, sheetW: 40, sheetL: 54, up, oversPct: 0 }],
    });
    expect(partition({}, line(4)).over).toEqual([]);
    expect(partition({}, line(40)).over).toEqual([["set", 40, 4]]);
  });

  it("is told of pads and boxes by hand", () => {
    const sheet = (up: number) => [{ auto: false, sheetW: 48, sheetL: 40, up, oversPct: null }];
    const pad = (up: number) =>
      over("pad", (d) => ({
        L: 20,
        W: 12,
        padSheet: { ...d.padSheet, mode: "manual" },
        orderSheets: sheet(up),
      })).over;
    expect(pad(8)).toEqual([]);
    expect(pad(30)).toEqual([["sheet", 30, 8]]);
    const box = (up: number) => over("slotted", () => ({ orderSheets: sheet(up) })).over;
    expect(box(1)).toEqual([]);
    expect(box(50)).toMatchObject([["sheet", 50, expect.any(Number)]]);
  });

  const custom = (
    rest: Record<string, unknown>,
    line: { sheetW: number; sheetL: number; outs: number; dieSheet?: object },
  ) =>
    over("custom", (d) => ({
      board: [
        {
          ...(d.board as ReadonlyArray<object>)[0],
          board: null,
          desc: "ZZ",
          piecesPerUnit: 1,
          ...line,
        },
      ],
      ...rest,
    })).over;

  it("holds a custom quote to the blank its box size makes now", () => {
    const on = (outs: number) => ({ sheetW: 36.75, sheetL: 45.75, outs });
    const big = { style: "RSC", dims: { L: 12, W: 10, D: 8 } };
    // Worked out on the screen, whether or not a sheet was ever ordered to it.
    expect(custom(big, on(2))).toEqual([]);
    expect(custom(big, on(3))).toEqual([["board.0", 3, 2]]);
    // The box made smaller since: the blank it was ordered to decides nothing.
    const small = {
      style: "RSC",
      dims: { L: 6, W: 5, D: 4 },
      blank: { w: 18.375, l: 45.75 },
    };
    const most = mostInRows({ w: 9.375, l: 23.75 }, { w: 36.75, l: 45.75 });
    expect(most).toBeGreaterThanOrEqual(4);
    expect(custom(small, on(most))).toEqual([]);
    expect(custom(small, on(most + 1))).toEqual([["board.0", most + 1, most]]);
    // No blank is worked out for it: nothing to hold it to.
    expect(custom({ ...small, style: "Custom" }, on(50))).toEqual([]);
  });

  it("fills in a custom quote's blanks one way round, and takes one more with some turned", () => {
    // A box's flute runs one way, so the button never counts on turned blanks.
    const tray = { style: "Tray", dims: { L: 19.625, W: 11.625, D: 4 } };
    const blank = { w: 20, l: 28 };
    expect(customSuggestBlank(tray.style, tray.dims, null)).toEqual(blank);
    expect(customOutsOnSheet(blank, 48, 96)).toBe(6);
    const on = (outs: number) => custom(tray, { sheetW: 48, sheetL: 96, outs });
    expect(on(7)).toEqual([]);
    expect(on(8)).toEqual([["board.0", 8, 7]]);
  });

  it("asks about a die on its sheet only past twice the sheet", () => {
    const die = (along: number, finished: number | null) =>
      custom(
        { style: "Die-cut", blank: { w: 12, l: 20 } },
        {
          sheetW: 0,
          sheetL: 0,
          outs: 1,
          dieSheet: {
            across: 1,
            along,
            finishedW: finished,
            finishedL: finished,
            trimW: 0,
            trimL: 0,
          },
        },
      );
    // As many as it likes side by side: the sheet is made to the die.
    expect(die(9, null)).toEqual([]);
    // 48 × 48 is 2,304 sq in: 19 of 240 may nest into it, 20 are more than twice it.
    expect(die(19, 48)).toEqual([]);
    expect(die(20, 48)).toEqual([["board.0", 20, 8]]);
  });

  it("is the most pads any way round off a roll, and says to lower the number out", () => {
    const pads = (numberOut: number | null) =>
      over("pad", () => ({
        L: 11,
        W: 11,
        rollStock: {
          material: "ZZ 40pt chip",
          costPerTon: 1000,
          weightPerMSF: 100,
          cut: "die",
          rollW: 48,
          numberOut,
          trim: 1,
        },
      }));
    const most = pads(400).over[0]![2] as number;
    expect(pads(most).over).toEqual([]);
    expect(pads(most).result.columns[0]!.unpriced).toBeUndefined();
    const { result } = pads(most + 1);
    expect(result.overLayout).toMatchObject([{ typed: most + 1, fits: most }]);
    expect(result.columns[0]!.unpriced).toBe(
      `${most + 1} out don't fit the roll: lower the number out to ${most} or less`,
    );
    expect(result.warnings.join(" ")).toContain(`Lower the number out to ${most} or less`);
  });

  it("knows a blank that doesn't fit on its sheet, whatever the quote type calls it", () => {
    const said = (type: QuoteTypeId, rest: Parameters<typeof over>[1]) =>
      over(type, rest).result.warnings.filter(isSheetTooSmall);
    const sheet = (sheetW: number, sheetL: number, more = {}) => ({
      orderSheets: [{ auto: false, sheetW, sheetL, up: 1, oversPct: null, ...more }],
    });
    const box = { L: 20, W: 15, D: 12 };
    expect(said("slotted", () => ({ ...box }))).toEqual([]);
    expect(said("slotted", () => ({ ...box, ...sheet(28, 73) }))).toEqual([]);
    expect(said("slotted", () => ({ ...box, ...sheet(27.375, 71.75) }))).toHaveLength(1);
    expect(said("slotted", () => ({ ...box, ...sheet(73, 28) }))).toHaveLength(1);
    expect(said("slotted", () => ({ ...box, ...sheet(20, 20, { stock: true }) }))).toHaveLength(1);
    const pad = (w: number, l: number) =>
      said("pad", (d) => ({
        L: 30,
        W: 20,
        padSheet: { ...d.padSheet, mode: "manual" },
        ...sheet(w, l),
      }));
    expect([pad(30, 20), pad(20, 30)]).toEqual([[], []]);
    expect(pad(19, 30)).toHaveLength(1);
    const stock = { mode: "stock", stockW: 20, stockL: 20 };
    // Its sheet to order stays as it was, so nothing else would say so.
    expect(said("pad", () => ({ L: 30, W: 30, padSheet: stock }))).toEqual([
      "The blank (30 × 30) doesn't fit on the 20 × 20 stock sheet: choose another sheet.",
    ]);
    // On a custom sheet it is cut to the pad, whatever stock size was left behind.
    expect(said("pad", () => ({ L: 30, W: 30, padSheet: { ...stock, mode: "custom" } }))).toEqual(
      [],
    );
    expect(said("diecut", () => ({ dcShape: "flat", L: 30, W: 30, padSheet: stock }))).toHaveLength(
      1,
    );
    expect(
      said("partition", (d) => ({
        material: "board",
        L: 40,
        W: 40,
        H: 10,
        sheet: { ...d.sheet, ...stock },
      })),
    ).toHaveLength(1);
  });

  it("knows a partition that doesn't fit, its pieces apart or its sheet typed by hand", () => {
    const said = (r: ReturnType<typeof over>) => r.result.warnings.filter(isSheetTooSmall).length;
    const small = { stockW: 8, stockL: 8 };
    const apart = { cutting: { method: "slotted", together: false, dieTrim: 0.5, dies: {} } };
    expect(said(partition({ layout: "pieces" }, apart))).toBe(0);
    expect(said(partition({ layout: "pieces", ...small }, apart))).toBe(2);
    expect(said(partition({ ...small, sets: 1 }))).toBe(1);
    const typed = (up: number, sheetW: number, sheetL: number) =>
      partition(
        { mode: "manual" },
        { costFromSheets: true, orderSheets: [{ key: "set", auto: false, sheetW, sheetL, up }] },
      );
    expect(said(typed(1, 48, 80))).toBe(0);
    expect(said(typed(1, 20, 20))).toBe(1);
    // More than one is asked about as a number over the layout, and only as that.
    for (const several of [typed(3, 20, 20), partition({ ...small, sets: 5 })]) {
      expect([said(several), several.over.length]).toEqual([0, 1]);
    }
  });

  it("says so in words, and only once it is new", () => {
    const o = { key: "set", what: "whole partitions", typed: 40, fits: 3 };
    expect(layoutFitsText(o)).toBe("The layout fits 3 a sheet");
    expect(layoutFitsText({ fits: 0 })).toBe("None fit on this sheet");
    expect(overLayoutDoubt(o)).toBe(
      "40 whole partitions a sheet is more than the layout fits, 3: the job would run short of sheets.",
    );
    expect(newlyOver([o], [o])).toEqual([]);
    expect(newlyOver([o], [{ ...o, typed: 41 }])).toHaveLength(1);
  });
});

describe("a number out on an item", () => {
  const item: ItemOnSheets = {
    blankWidth16ths: 24 * 16,
    blankLength16ths: 40 * 16,
    numberOutDeckle: 2,
    numberOutChop: 2,
    sheetDeckle16ths: 50 * 16,
    sheetChop16ths: 82 * 16,
    blank2Width16ths: 0,
    blank2Length16ths: 0,
    numberOutDeckle2: 1,
    numberOutChop2: 1,
    sheet2Deckle16ths: 0,
    sheet2Chop16ths: 0,
    dieWidth16ths: 0,
    dieLength16ths: 0,
    stockBoardPartId: null,
    partitionPieces: null,
  };
  const found = (
    patch: Partial<ItemOnSheets>,
    stock = null as null | { deckle: number; chop: number },
  ) => itemOverLayout({ ...item, ...patch }, stock).map((o) => [o.key, o.typed, o.fits]);

  it("is held to its sheet, or its stock board's", () => {
    expect(found({})).toEqual([]);
    expect(found({ numberOutChop: 3 })).toEqual([["sheet", 6, 4]]);
    const none = { sheetDeckle16ths: 0, sheetChop16ths: 0, numberOutChop: 3 };
    expect(found(none)).toEqual([]);
    expect(found(none, { deckle: 50 * 16, chop: 82 * 16 })).toEqual([["sheet", 6, 4]]);
  });

  it("may be more than rows hold on a die that goes on its sheet, up to twice the sheet", () => {
    const die = { dieWidth16ths: 780, dieLength16ths: 1300 };
    // 50 × 82 is 4,100 sq in, and a blank 960: eight may nest, nine can't.
    expect(found({ ...die, numberOutChop: 4 })).toEqual([]);
    expect(found({ ...die, numberOutDeckle: 3, numberOutChop: 3 })).toEqual([["sheet", 9, 4]]);
  });

  it("is told of whole partitions as they are typed, not of their long pieces", () => {
    const typed = (numberOutDeckle: number, numberOutChop: number) =>
      firstSheetOver({
        ...item,
        blankWidth16ths: 8 * 16,
        blankLength16ths: 15 * 16,
        sheetDeckle16ths: 24 * 16,
        sheetChop16ths: 70 * 16,
        numberOutDeckle,
        numberOutChop,
        partitionPieces: {
          cells: "6 cell - 2 x 3",
          method: "slotted",
          together: true,
          dieTrimIn: 0,
          pieces: [
            { key: "long", label: "Long pieces", perUnit: 1, heightIn: 8, lengthIn: 15, slots: 2 },
            {
              key: "short",
              label: "Short pieces",
              perUnit: 2,
              heightIn: 8,
              lengthIn: 10,
              slots: 1,
            },
          ],
          sheets: [],
        },
      });
    // Six long pieces wide is twice the sheet, but six partitions come off it.
    expect(typed(6, 1)).toBeNull();
    expect(overLayoutDoubt(typed(1, 41)!)).toContain(
      "41 whole partitions a sheet is more than the layout fits, 6:",
    );
    expect(firstSheetOver({ ...item, numberOutChop: 3 })).toMatchObject({ typed: 6, fits: 4 });
  });
});
