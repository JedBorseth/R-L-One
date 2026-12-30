import { JobSheet } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import {
  dieOnSheet,
  dieSheetDrawing,
  dieSheetFacts,
  hasDieSheet,
} from "@/components/production/die-on-sheet";
import * as fx from "../scripts/pdf/production-fixtures.ts";

const four = fx.dieCutFourOut;

describe("a die cut on its sheet", () => {
  it("gives the finished size and the sheet size with its trim", () => {
    expect(dieSheetFacts(four)).toMatchObject([
      { label: "Finished size (W × L)", value: "39″ × 50″" },
      { label: "Sheet size (W × L)", value: "40″ × 51″ (1″ trim)" },
    ]);
    expect(dieSheetFacts(fx.dieCutPad)[1]?.value).toBe("21.5″ × 38.5″ (1″ × 1.5″ trim)");
  });

  it("draws every piece inside the finished size, inside the sheet", () => {
    for (const sheet of [four, fx.dieCutOneOut, fx.dieCutPad, fx.dieCutMailer]) {
      const d = dieSheetDrawing(sheet);
      if (!d) throw new Error(`no drawing for job ${sheet.woNo}`);
      expect(d.pieces).toHaveLength(sheet.numberOutDeckle * sheet.numberOutChop);
      const within = (a: typeof d.die, b: typeof d.die) =>
        a.x >= b.x - 0.01 &&
        a.y >= b.y - 0.01 &&
        a.x + a.w <= b.x + b.w + 0.01 &&
        a.y + a.h <= b.y + b.h + 0.01;
      expect(within(d.die, d.sheet)).toBe(true);
      expect(d.pieces.every((p) => within(p, d.die))).toBe(true);
    }
  });

  it("measures the pieces when several come out and the item has no finished size", () => {
    expect(dieSheetFacts(fx.dieCutMailer)[0]).toMatchObject({
      value: null,
      missing: "Not on the item",
    });
    expect(dieSheetDrawing(fx.dieCutMailer)?.labels[0]?.text).toBe("Pieces 25″");
  });

  it("keeps the perimeter for one out with no finished size", () => {
    const one = new JobSheet({ ...fx.dieCutOneOut, die: null });
    expect(hasDieSheet(one)).toBe(false);
    expect(dieSheetFacts(one)).toEqual([{ label: "Blank", value: "0.5″ perimeter all round" }]);
  });

  it("draws nothing when the die and the sheet do not go together", () => {
    // Moved to a stock sheet that takes another number out.
    expect(dieOnSheet(new JobSheet({ ...four, numberOutDeckle: 1 }))).toBeNull();
    // A die bigger than its sheet.
    const big = { width16ths: 700, length16ths: 800, numberOutDeckle: 2, numberOutChop: 2 };
    expect(dieOnSheet(new JobSheet({ ...four, die: big }))).toBeNull();
  });
});
