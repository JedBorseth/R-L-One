import { JobSheet } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import {
  dieOnSheet,
  dieSheetDrawing,
  dieSheetFacts,
  dieText,
  hasDieSheet,
} from "@/components/production/die-on-sheet";
import * as fx from "../scripts/pdf/production-fixtures.ts";

const four = fx.dieCutFourOut;

describe("a die cut on its sheet", () => {
  it("gives the finished size and the sheet size with its trim", () => {
    expect(dieSheetFacts(four)).toMatchObject([
      { label: "Die size (W × L)", value: "39″ × 50″" },
      { label: "Sheet size (1″ trim)", value: "40″ × 51″" },
    ]);
    expect(dieText(four)).toBe("ZZD-222, 4 out");
    expect(dieSheetFacts(fx.dieCutPad)[1]?.label).toBe("Sheet size (1″ × 1.5″ trim)");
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

  it("marks the die's size, and one piece's size in the first piece", () => {
    const d = dieSheetDrawing(four);
    expect(d?.labels.map((l) => l.text)).toEqual(["Die 50″", "Die 39″", "Sheet 51″", "Sheet 40″"]);
    expect(d?.pieceNote?.size).toBe("19.5″ × 25″");
    // One out, the piece is the die.
    expect(dieSheetDrawing(fx.dieCutOneOut)?.pieceNote).toBeNull();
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

  it("takes a partition's die size from the sheets it cuts", () => {
    const p = fx.partition.partition;
    if (!p) throw new Error("the partition has its pieces");
    const cut = (dies: ReadonlyArray<readonly [number, number]>) =>
      new JobSheet({
        ...fx.partition,
        dieCut: true,
        dieRef: "ZZD-9",
        die: null,
        partition: {
          ...p,
          sheets: dies.map(([dieWidthIn, dieLengthIn], i) => ({
            ...p.sheets[0]!,
            key: i === 0 ? "long" : "short",
            label: i === 0 ? "Long pieces" : "Short pieces",
            dieWidthIn,
            dieLengthIn,
          })),
        },
      });
    expect(dieSheetFacts(cut([[39.375, 50.875]]))[0]).toMatchObject({
      label: "Die size (W × L)",
      value: "39.375 × 50.875″",
    });
    expect(
      dieSheetFacts(
        cut([
          [39, 50],
          [20, 30],
        ]),
      )[0]?.value,
    ).toBe("long pieces 39 × 50″, short pieces 20 × 30″");
  });
});
