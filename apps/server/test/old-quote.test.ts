import { describe, expect, it } from "@effect/vitest";
import { DEFAULT_SETTINGS, makeQuotingContext } from "@rl-one/domain/quoting";
import { cellTypeOf, type OldItem, oldQuoteShape } from "../src/quote-import/OldQuote.ts";

/**
 * Which quote an old quote letter becomes (docs/quote-import.md, "What the loader does"). A type
 * that needs a size and a board is used only when both were read: a value nobody read must
 * never look like one that was. Made-up ZZ data only.
 */

const ctx = makeQuotingContext({ settings: DEFAULT_SETTINGS, rates: {}, books: [] }, "2026-12-29");
const old = (over: Partial<OldItem> = {}): OldItem => ({
  styleNo: "201",
  description: "ZZ box",
  length: 10,
  width: 8,
  depth: 6,
  dieCut: false,
  dieRef: "",
  printed: false,
  printRef: "",
  board: "ECT 32 C Kraft",
  cellLayout: null,
  breaks: [{ quantity: 500, price: 1.2345 }],
  priceUnitCode: "EAC",
  ...over,
});
const typeOf = (over: Partial<OldItem>) => oldQuoteShape(old(over), ctx).quoteType;

describe("oldQuoteShape", () => {
  it("picks the quote type from the style, when size and board were read", () => {
    expect(typeOf({})).toBe("slotted");
    expect(oldQuoteShape(old({ styleNo: "503" }), ctx).inputs).toMatchObject({ flaps: "SLEEVE" });
    expect(typeOf({ styleNo: "901", depth: 0 })).toBe("pad");
    expect(typeOf({ styleNo: "409" })).toBe("wrap");
    expect(typeOf({ styleNo: "300", description: "ZZ tray" })).toBe("tray");
    expect(typeOf({ styleNo: "101", depth: 0, dieRef: "ZZ-1" })).toBe("diecut");
    expect(typeOf({ styleNo: "933", cellLayout: "12 Cell (3 x 4)" })).toBe("partition");
  });

  it("makes a Custom quote saying why, never guessing what was not read", () => {
    for (const [over, why] of [
      [{ styleNo: null }, "the style"],
      [{ length: 0, width: 0, depth: 0 }, "the size"],
      [{ depth: 0 }, "the depth"],
      [{ board: null }, "the board"],
      [{ board: "ECT 32" }, "the flute"],
      [{ styleNo: "933", cellLayout: null }, "the cells"],
    ] as ReadonlyArray<[Partial<OldItem>, string]>) {
      const shape = oldQuoteShape(old(over), ctx);
      expect(shape.quoteType).toBe("custom");
      expect(shape.notes.join()).toContain(why);
    }
    // A flat die-cut quote has no depth to keep, so one with a depth is Custom.
    expect(typeOf({ styleNo: "101" })).toBe("custom");
    // The lid and base of a telescopic box are not one tray.
    expect(typeOf({ styleNo: "300", description: "ZZ telescopic tray" })).toBe("custom");
  });

  it("keeps the letter's prices to the fourth decimal, each or per thousand", () => {
    expect(oldQuoteShape(old(), ctx).priceOverrides).toMatchObject({ "500": 1.2345 });
    const perM = oldQuoteShape(
      old({ priceUnitCode: "THO", breaks: [{ quantity: 5000, price: 86.9 }] }),
      ctx,
    );
    expect(perM.priceUnit).toBe("per_m");
    expect(perM.priceOverrides).toMatchObject({ "5000": 0.0869 });
    const none = oldQuoteShape(old({ breaks: [] }), ctx);
    expect(none.priceOverrides).toEqual({});
    expect(none.notes.join()).toContain("not what the customer was quoted");
  });

  it("reads a partition's size in millimetres as inches, and says so", () => {
    const shape = oldQuoteShape(
      old({
        styleNo: "933",
        length: 254,
        width: 203.2,
        depth: 101.6,
        cellLayout: "12 Cell (3 x 4)",
      }),
      ctx,
    );
    expect(shape.inputs).toMatchObject({ L: 10, W: 8, H: 4 });
    expect(shape.notes.join()).toContain("millimetres");
  });

  it("names a cell layout only when just one fits", () => {
    expect(cellTypeOf("12 Cell (3 x 4)", "", ctx)).toBe("12 cell - 3 x 4");
    // 24 cells are 3 x 8 or 4 x 6.
    expect(cellTypeOf(null, "24 cell partition", ctx)).toBeNull();
    expect(cellTypeOf("98 Cell", "", ctx)).toBeNull();
  });
});
