import { describe, expect, it } from "vitest";
import {
  checkSheet,
  dieFromPressSheet,
  ONE_PRESS_SHEET,
  orderSheetOf,
  orderSheetsNeeded,
  pressSheetFromDie,
  pressSheetsPerOrderSheet,
  SupplierSheetLimit,
  sheetLimitMisses,
  startingTrimSides,
  suggestOrderLayouts,
  trimFor,
  trimSidesOf,
} from "../src/SheetSize.ts";

/** Inches to sixteenths. */
const s = (inches: number) => Math.round(inches * 16);
const dims = (w: number, l: number) => ({ width16ths: s(w), length16ths: s(l) });

/** Trello card 101's five board suppliers, made up as ZZSUPA…ZZSUPE (inches). */
const limit = (code: string, minW: number, minL: number, maxW: number, maxL: number) =>
  new SupplierSheetLimit({
    supplierCode: code,
    supplierName: `Supplier ${code.slice(-1)}`,
    minWidth16ths: s(minW),
    minLength16ths: s(minL),
    maxWidth16ths: s(maxW),
    maxLength16ths: s(maxL),
    updatedBy: null,
    updatedAt: "2026-12-24T00:00:00Z",
  });
const limits = [
  limit("ZZSUPA", 7, 22.5, 109, 200),
  limit("ZZSUPB", 13, 30, 96, 200),
  limit("ZZSUPC", 11, 31.5, 80, 120),
  limit("ZZSUPD", 11, 22, 110, 200),
  limit("ZZSUPE", 6, 19.5, 104, 200),
];
const TARGET = dims(40, 48);

describe("die size and press sheet", () => {
  it("die 18 x 22.5 with 1in trim each way is a 19 x 23.5 press sheet, and back", () => {
    const trim = dims(1, 1);
    expect(pressSheetFromDie(dims(18, 22.5), trim)).toEqual(dims(19, 23.5));
    expect(dieFromPressSheet(dims(19, 23.5), trim)).toEqual(dims(18, 22.5));
  });

  it("trims width only, length only, both or none", () => {
    const die = dims(18, 22.5);
    expect(pressSheetFromDie(die, dims(1, 0))).toEqual(dims(19, 22.5));
    expect(pressSheetFromDie(die, dims(0, 0.5))).toEqual(dims(18, 23));
    expect(pressSheetFromDie(die, dims(0, 0))).toEqual(die);
    expect(trimSidesOf(dims(1, 0))).toBe("width");
    expect(trimSidesOf(dims(0, 1))).toBe("length");
    expect(trimSidesOf(dims(1, 1))).toBe("both");
    expect(trimSidesOf(dims(0, 0))).toBe("none");
    expect(trimFor("width", dims(0, 0), s(1))).toEqual(dims(1, 0));
    expect(trimFor("length", dims(0.5, 0.75), s(1))).toEqual(dims(0, 0.75));
    expect(trimFor("none", dims(1, 1), s(1))).toEqual(dims(0, 0));
  });

  it("starts a full die cut with trim both ways and the others with none", () => {
    expect(startingTrimSides("full")).toBe("both");
    expect(startingTrimSides("partial")).toBe("none");
    expect(startingTrimSides("features")).toBe("none");
  });

  it("refuses a die size from a press sheet smaller than its trim", () => {
    expect(dieFromPressSheet(dims(1, 20), dims(1, 1))).toBeNull();
  });
});

describe("supplier sheet limits", () => {
  it("warns a 19 x 23.5 sheet for B and C on length and passes A, D and E", () => {
    const check = checkSheet(dims(19, 23.5), limits, "ZZSUPB");
    expect(check.chosen?.misses).toEqual([{ side: "length", bound: "min", limit16ths: s(30) }]);
    expect(check.canMake.map((l) => l.supplierCode)).toEqual(["ZZSUPA", "ZZSUPD", "ZZSUPE"]);
    expect(check.cannotMake.map((l) => [l.supplierCode, l.misses.map((m) => m.side)])).toEqual([
      ["ZZSUPB", ["length"]],
      ["ZZSUPC", ["length"]],
    ]);
  });

  it("passes the 38 x 47 order sheet for all five", () => {
    expect(checkSheet(dims(38, 47), limits, null).canMake).toHaveLength(5);
  });

  it("clears B's warning when its minimum length drops from 30 to 23", () => {
    const changed = limits.map((l) =>
      l.supplierCode === "ZZSUPB" ? new SupplierSheetLimit({ ...l, minLength16ths: s(23) }) : l,
    );
    expect(checkSheet(dims(19, 23.5), changed, "ZZSUPB").chosen?.misses).toEqual([]);
  });

  it("checks width to width and length to length, never turned round", () => {
    // 120 x 30 is too wide for C (max width 80) even though turned it would fit.
    expect(sheetLimitMisses(dims(100, 30), limits[2]!)).toContainEqual({
      side: "width",
      bound: "max",
      limit16ths: s(80),
    });
  });
});

describe("order sheet", () => {
  it("suggests 2 x 2 press sheets, 38 x 47, for a 19 x 23.5 press sheet", () => {
    const [best, ...rest] = suggestOrderLayouts(dims(19, 23.5), { target: TARGET, limits });
    expect(best).toMatchObject({ across: 2, along: 2, sheet: dims(38, 47), perOrderSheet: 4 });
    expect(best?.canMake).toHaveLength(5);
    // One press sheet per order sheet is always offered.
    expect([best, ...rest].some((x) => x?.perOrderSheet === 1)).toBe(true);
  });

  it("aims for 48 x 40 too", () => {
    const [best] = suggestOrderLayouts(dims(24, 20), { target: TARGET });
    expect(best?.sheet).toEqual(dims(48, 40));
  });

  it("adds the extra trim for cutting down", () => {
    expect(
      orderSheetOf(dims(19, 23.5), {
        across: 2,
        along: 2,
        trimWidth16ths: s(0.5),
        trimLength16ths: 0,
      }),
    ).toEqual(dims(38.5, 47));
    expect(orderSheetOf(dims(19, 23.5), ONE_PRESS_SHEET)).toEqual(dims(19, 23.5));
  });

  it("orders 625 sheets for 10,000 boxes on a 4-up die, 4 press sheets a sheet", () => {
    const per = pressSheetsPerOrderSheet({ ...ONE_PRESS_SHEET, across: 2, along: 2 });
    expect(per).toBe(4);
    expect(orderSheetsNeeded(10_000, 4, per)).toBe(625);
    // Cut down to 2,500 press sheets.
    expect(orderSheetsNeeded(10_000, 4, 1)).toBe(2500);
  });
});
