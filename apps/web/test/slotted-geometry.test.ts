import { JobSheet } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import { nextPlace } from "@/components/production/production-tag-run";
import {
  flapsOf,
  isHalfSlotted,
  missingDrawing,
  sheetSplit,
  slottedGeometry,
} from "@/components/production/slotted-geometry";
import * as fx from "../scripts/pdf/production-fixtures.ts";

/** What the PDF and the browser's job sheet both draw a slotted blank and its sheet from. */

const flapsOn = (sheet: JobSheet) => {
  const g = slottedGeometry(sheet);
  if (!g) throw new Error(`no blank drawn for job ${sheet.woNo}`);
  return flapsOf(g);
};

describe("a slotted blank", () => {
  it("has flaps on one side only when half slotted, whichever way its scores are kept", () => {
    expect(flapsOn(fx.halfSlotted)).toEqual([{ from: 0, to: 146 }]);
    const bodyFirst = new JobSheet({ ...fx.halfSlotted, millScores16ths: [192, 146] });
    expect(flapsOn(bodyFirst)).toEqual([{ from: 192, to: 338 }]);
    expect([fx.halfSlotted, bodyFirst, fx.plainRsc].map(isHalfSlotted)).toEqual([
      true,
      true,
      false,
    ]);
    expect(flapsOn(fx.plainRsc)).toHaveLength(2);
  });

  it("keeps an extra score across the body out of the flaps", () => {
    expect(flapsOn(fx.extraScore)).toEqual([
      { from: 0, to: 78 },
      { from: 290, to: 368 },
    ]);
  });

  it("draws no scores that don't add up to the blank", () => {
    expect(
      slottedGeometry(new JobSheet({ ...fx.plainRsc, millScores16ths: [10, 20, 10] })),
    ).toBeNull();
  });
});

describe("the pieces on a sheet", () => {
  const on = (over: { readonly numberUp?: number; readonly sheetDeckle16ths?: number }) => {
    const board = fx.oldPad.board;
    if (!board) throw new Error("the pad has a sheet");
    return new JobSheet({ ...fx.oldPad, board: { ...board, ...over } });
  };

  it("finds the one way 30 pads fit a sheet the item calls 1 × 30", () => {
    // 11.875" × 15.125" on 71.25" × 80": 6 × 5, never a strip of 30.
    expect(sheetSplit(on({ sheetDeckle16ths: 1140 }))).toEqual({
      across: 6,
      down: 5,
      w: 190,
      l: 242,
    });
  });

  it("gives no layout when the total fits more than one way, or not at all", () => {
    // On 76" they lie 6 × 5, or 5 × 6 turned.
    expect(sheetSplit(on({}))).toBeNull();
    expect(sheetSplit(on({ numberUp: 300 }))).toBeNull();
  });
});

describe("a job whose item lacks its figures", () => {
  it("draws nothing from a stand-in size", () => {
    expect(missingDrawing(fx.partitionNoPieces, "partition", "partition")).toBe("pieces");
    expect(missingDrawing(fx.noBlank, "box", "box")).toBe("blank");
    expect(missingDrawing(fx.plainRsc, "box", "box")).toBeNull();
  });

  it("never sends work with no steps to stock", () => {
    expect(nextPlace(fx.partitionNoPieces, null).code).toBe("No steps");
    // A kit is assembled into stock and may have none.
    const kit = new JobSheet({ ...fx.threeLayers, operations: [] });
    expect(nextPlace(kit, null).code).toBe("Stock");
  });
});
