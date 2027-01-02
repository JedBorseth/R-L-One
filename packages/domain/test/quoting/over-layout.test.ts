import { describe, expect, it } from "vitest";
import { type ItemOnSheets, itemOverLayout } from "../../src/ItemOverLayout.ts";
import type { QuoteTypeId } from "../../src/Quote.ts";
import {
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
  it("is the most in rows, whichever way round", () => {
    expect(mostInRows({ w: 10, l: 12 }, { w: 48, l: 80 })).toBe(32);
    expect(mostInRows({ w: 20, l: 50 }, { w: 48, l: 40 })).toBe(0);
    expect(mostInRows({ w: 20, l: 40 }, { w: 40, l: 20 })).toBe(1);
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

  it("is told of pads, boxes and custom board by hand", () => {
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
    const custom = (outs: number) =>
      over("custom", (d) => ({
        blank: { w: 12, l: 20 },
        board: [
          {
            ...(d.board as ReadonlyArray<object>)[0],
            desc: "ZZ",
            sheetW: 48,
            sheetL: 40,
            outs,
            piecesPerUnit: 1,
          },
        ],
      })).over;
    expect(custom(8)).toEqual([]);
    expect(custom(9)).toEqual([["board.0", 9, 8]]);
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
    // A die that goes on its sheet may nest its pieces.
    expect(found({ numberOutChop: 3, dieWidth16ths: 780, dieLength16ths: 1300 })).toEqual([]);
  });
});
