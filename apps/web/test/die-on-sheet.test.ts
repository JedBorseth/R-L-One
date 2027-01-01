import { JobSheet } from "@rl-one/domain";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  dieOnSheet,
  dieSheetDrawing,
  dieSheetFacts,
  dieText,
  hasDieSheet,
  partitionFlute,
  partitionSheetDrawings,
  stackDrawings,
} from "@/components/production/die-on-sheet";
import { DocketDrawings } from "@/components/production/docket-drawings";
import { docketFigures } from "@/components/production/pdf/drawings";
import { specFacts } from "@/components/production/spec-facts";
import { givenMm } from "@/lib/units";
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
      const within = (a: typeof d.sheet, b: typeof d.sheet) =>
        a.x >= b.x - 0.01 &&
        a.y >= b.y - 0.01 &&
        a.x + a.w <= b.x + b.w + 0.01 &&
        a.y + a.h <= b.y + b.h + 0.01;
      const { die } = d;
      if (!die) throw new Error(`no die for job ${sheet.woNo}`);
      expect(within(die, d.sheet)).toBe(true);
      expect(d.pieces.every((p) => within(p, die))).toBe(true);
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

/** The figures the PDF of a job's own docket draws. */
const figures = (sheet: JobSheet) => docketFigures(sheet, sheet.docketType, false, null);

describe("the sheet's layout on a job sheet", () => {
  // It went from every partition's job sheet once, when a drawing of equal blanks was taken off.
  it("is there for a partition and for a die cut, with every piece on it", () => {
    for (const [name, sheet, cut] of [
      ["pieces on a sheet each", fx.partition, 18],
      ["whole partitions", fx.partitionTogether, 20],
      ["whole partitions, die cut", fx.partitionDieCut, 15],
      ["die cut, 4 out", fx.dieCutFourOut, 4],
      ["die cut pad", fx.dieCutPad, null],
      ["die cut mailer", fx.dieCutMailer, null],
    ] as const) {
      expect(
        figures(sheet).map((f) => f.key),
        name,
      ).toContain("sheet");
      const drawn = sheet.partition
        ? partitionSheetDrawings(sheet)
        : [dieSheetDrawing(sheet)].filter((d) => d !== null);
      if (cut !== null) expect(drawn.flatMap((d) => d.pieces).length, name).toBe(cut);
    }
  });

  it("is on the screen's copy too", () => {
    const html = (sheet: JobSheet) =>
      renderToStaticMarkup(createElement(DocketDrawings, { sheet, docket: sheet.docketType }));
    expect(html(fx.partition)).toContain("8 long a sheet; 10 short a sheet");
    expect(html(fx.partitionTogether)).toContain("4 partitions a sheet, long pieces shaded");
    expect(html(fx.partitionDieCut)).toContain("3 partitions a sheet, long pieces shaded");
    expect(html(fx.dieCutFourOut)).toContain("2 × 2 = 4 out");
  });

  it("keeps a partition's long and short pieces beside it", () => {
    for (const sheet of [fx.partition, fx.partitionTogether, fx.partitionDieCut]) {
      expect(figures(sheet).map((f) => f.key)).toEqual(["long", "short", "sheet"]);
    }
  });

  it("tells long pieces from short ones, and draws none over another or off the die", () => {
    const [slotted] = partitionSheetDrawings(fx.partitionTogether);
    const [dieCut] = partitionSheetDrawings(fx.partitionDieCut);
    expect(slotted?.shaded).toHaveLength(8);
    expect(slotted?.names.map((n) => n.text)).toEqual(["Long", "Short"]);
    expect(slotted?.die).toBeNull();
    expect(dieCut?.labels.map((l) => l.text)).toContain("Die 51.25″");
    for (const d of [slotted!, dieCut!]) {
      const edge = d.die ?? d.sheet;
      d.pieces.forEach((a, i) => {
        expect(a.x >= edge.x - 0.5 && a.x + a.w <= edge.x + edge.w + 0.5).toBe(true);
        expect(a.y >= edge.y - 0.5 && a.y + a.h <= edge.y + edge.h + 0.5).toBe(true);
        for (const b of d.pieces.slice(i + 1)) {
          const apart =
            a.x + a.w <= b.x + 0.01 ||
            b.x + b.w <= a.x + 0.01 ||
            a.y + a.h <= b.y + 0.01 ||
            b.y + b.h <= a.y + 0.01;
          expect(apart).toBe(true);
        }
      });
    }
  });

  it("is left out when that many do not fit as the item lists them", () => {
    const p = fx.partitionTogether.partition!;
    const tooMany = new JobSheet({
      ...fx.partitionTogether,
      partition: { ...p, sheets: p.sheets.map((s) => ({ ...s, up: 9 })) },
    });
    expect(partitionSheetDrawings(tooMany)).toEqual([]);
  });
});

/** A partition cut in two kinds of sheet, its pieces `high` by 12 and by 9 inches. */
const separate = (
  high: number,
  ...sheets: ReadonlyArray<readonly [w: number, l: number, up: number]>
) => {
  const p = fx.partition.partition!;
  return new JobSheet({
    ...fx.partition,
    partition: {
      ...p,
      pieces: p.pieces.map((x) => ({
        ...x,
        label: `${x.label} pieces`,
        heightIn: high,
        lengthIn: x.key === "long" ? 12 : 9,
      })),
      sheets: p.sheets.map((s, i) => ({
        ...s,
        label: `${s.label} pieces`,
        widthIn: sheets[i]![0],
        lengthIn: sheets[i]![1],
        up: sheets[i]![2],
      })),
    },
  });
};

describe("the flutes on a partition's drawings", () => {
  const html = (sheet: JobSheet) =>
    renderToStaticMarkup(createElement(DocketDrawings, { sheet, docket: sheet.docketType }));

  it("run the way the sheet's layout lays each piece, on its own drawing too", () => {
    // Long pieces 12 across the width, short ones with their height across it.
    const turned = separate(10, [48, 20, 8], [20, 36, 8]);
    expect(partitionFlute(turned, "long")).toBe("horizontal");
    expect(partitionFlute(turned, "short")).toBe("vertical");
    const ways = (sheet: JobSheet) => figures(sheet).map((f) => [f.key, f.flute]);
    expect(ways(turned)).toEqual([
      ["long", "horizontal"],
      ["short", "vertical"],
      ["sheet", "vertical"],
    ]);
    expect(ways(fx.partition).map(([, flute]) => flute)).toEqual(Array(3).fill("vertical"));
    // The mark is under all three on the screen's copy, one of them turned.
    expect(html(turned).match(/Flute direction/g)).toHaveLength(3);
    expect(html(turned).match(/rotate\(90deg\)/g)).toHaveLength(1);
    expect(html(fx.partition)).not.toContain("rotate(90deg)");
  });

  it("names the pieces beside the sheet when they are too small to be named in it", () => {
    const keys = (sheet: JobSheet) =>
      partitionSheetDrawings(sheet).map((d) => d.key.map((k) => k.text));
    expect(keys(separate(10, [20, 48, 8], [20, 36, 8]))).toEqual([[], []]);
    const small = separate(2, [40, 72, 120], [40, 72, 160]);
    expect(keys(small)).toEqual([["Long pieces"], ["Short pieces"]]);
    expect(html(small)).toContain(">Long pieces</text>");
    expect(html(small)).toContain(">Short pieces</text>");
    // Each stays under its own sheet, and inside the figure.
    const { drawings, height } = stackDrawings(partitionSheetDrawings(small));
    for (const d of drawings) {
      const [key] = d.key;
      expect(key!.y).toBeGreaterThan(Math.max(...d.labels.map((l) => l.y)));
      expect(key!.y).toBeLessThan(height);
    }
    expect(drawings[0]!.key[0]!.y).toBeLessThan(drawings[1]!.sheet.y);
  });

  it("keys whole partitions by the shade of their long pieces", () => {
    const p = fx.partitionTogether.partition!;
    const tiny = new JobSheet({
      ...fx.partitionTogether,
      partition: {
        ...p,
        pieces: p.pieces.map((x) => ({ ...x, heightIn: 2, lengthIn: x.key === "long" ? 12 : 10 })),
        sheets: p.sheets.map((s) => ({ ...s, up: 20 })),
      },
    });
    const [d] = partitionSheetDrawings(tiny);
    expect(d!.key.map((k) => [k.text, k.swatch?.shaded])).toEqual([
      ["Long", true],
      ["Short", false],
    ]);
    expect(partitionSheetDrawings(fx.partitionTogether)[0]!.key).toEqual([]);
  });
});

describe("a partition given in millimetres", () => {
  const detail = (sheet: JobSheet, key: string) =>
    specFacts(sheet).find((f) => f.key === key)?.detail;

  it("has the size given, not the sixteenth nearest to it", () => {
    expect(detail(fx.partitionDieCut, "size")).toBe("400 × 300.5 × 250 mm");
    expect(detail(fx.partitionDieCut, "long-size")).toBe("400 × 250 mm");
    expect(detail(fx.partitionDieCut, "short-size")).toBe("300.5 × 250 mm");
    expect(detail(fx.partitionDieCut, "long-slots")).toBe("100 mm apart, cut halfway");
  });

  it("is in whole millimetres when it was given in inches", () => {
    expect(detail(fx.partitionTogether, "size")).toBe("305 × 254 × 254 mm");
    expect(givenMm(11.8125)).toBe(300);
    expect(givenMm(11.813)).toBe(300);
    expect(givenMm(11.831)).toBe(300.5);
  });
});
