import { describe, expect, it } from "vitest";
import { boardUse } from "../src/BoardUse.ts";
import type { SpecPartition } from "../src/PartitionPieces.ts";
import {
  type PartitionItemSheet,
  partitionDocket,
  partitionFirstOnSheet,
  partitionNumberOut,
  partitionsOnSheet,
  partitionWorking,
} from "../src/PartitionSheets.ts";

/** A made-up slotted partition `h` high: `[pieces, length]` of its long and its short pieces. */
const slotted = (
  h: number,
  long: readonly [number, number],
  short: readonly [number, number],
  together = true,
): SpecPartition => ({
  cells: `${(long[0] + 1) * (short[0] + 1)} cell`,
  method: "slotted",
  together,
  dieTrimIn: 0,
  pieces: [
    {
      key: "long",
      label: "Long pieces",
      perUnit: long[0],
      heightIn: h,
      lengthIn: long[1],
      slots: short[0],
    },
    {
      key: "short",
      label: "Short pieces",
      perUnit: short[0],
      heightIn: h,
      lengthIn: short[1],
      slots: long[0],
    },
  ],
  sheets: [],
});
const sheet = (widthIn: number, lengthIn: number, asked?: number): PartitionItemSheet => ({
  widthIn,
  lengthIn,
  stock: false,
  asked,
});
const six = slotted(8, [1, 15], [2, 10]);
const twelve = slotted(9, [2, 16], [3, 12]);

const outOf = (
  p: SpecPartition,
  first: PartitionItemSheet,
  second: PartitionItemSheet | null = null,
) => {
  const out = partitionNumberOut(p, { first, second });
  if (!out.ok) throw new Error(out.message);
  return out;
};

describe("partitionNumberOut", () => {
  it("cuts six sets of a 6-cell partition from a sheet: 1,000 take 167, not 1,000", () => {
    // 15 + 2 × 10 = 35 of strip a set: two sets along 70, three 8 in strips across 24.
    const out = outOf(six, sheet(24, 70));
    expect(out.first).toEqual({ up: 6, across: 3, along: 2 });
    expect(out.second).toBeNull();
    expect(out.partition.sheets).toMatchObject([{ key: "set", up: 6, widthIn: 24, lengthIn: 70 }]);
    expect(partitionWorking(out.partition, 1000)).toEqual([
      "6 partitions a sheet (3 rows of 2 long + 4 short). 1,000 ÷ 6 = 167 sheets",
    ]);
  });

  it("cuts two sets of a 12-cell partition from a sheet, so half as many sheets", () => {
    // 2 × 16 + 3 × 12 = 68 of strip a set.
    const out = outOf(twelve, sheet(20, 70));
    expect(out.first.up).toBe(2);
    expect(partitionWorking(out.partition, 1000)[0]).toMatch(/1,000 ÷ 2 = 500 sheets$/);
  });

  it("keeps one sheet a partition when only one set fits", () => {
    expect(outOf(slotted(20, [1, 40], [1, 20]), sheet(24, 70)).first.up).toBe(1);
  });

  it("runs the strips along the sheet, with the flute standing, and across only when none fits", () => {
    // Eight strips of 40: four of 15 + 15 + 10, one of 15 + 10 + 10 and three of 4 × 10 are nine
    // sets. Across the 70 would give 2 × 5 = 10.
    expect(outOf(six, sheet(70, 40)).first.up).toBe(9);
    expect(partitionsOnSheet(six, 70, 12)).toMatchObject({ up: 2, turned: true });
  });

  it("lays an item's sheet out with what its number out counts", () => {
    // Twelve long pieces would come off it: six whole partitions do.
    expect(partitionFirstOnSheet(six, 24, 70)).toMatchObject({ up: 6, across: 3, down: 2 });
    expect(partitionFirstOnSheet(slotted(8, [1, 15], [2, 10], false), 24, 45).up).toBe(9);
    // A die cuts what it cuts, on any sheet that takes it.
    const die = (together: boolean, key: string): SpecPartition => ({
      ...slotted(8, [1, 15], [2, 10], together),
      method: "diecut",
      sheets: [
        {
          key,
          label: "ZZ",
          widthIn: 24,
          lengthIn: 40,
          up: 2,
          stock: false,
          rollWidthIn: null,
          dieWidthIn: 23,
          dieLengthIn: 39,
        },
      ],
    });
    expect(partitionFirstOnSheet(die(true, "set"), 48, 80).up).toBe(2);
    expect(partitionFirstOnSheet(die(false, "long"), 48, 80).up).toBe(2);
    expect(partitionFirstOnSheet(die(false, "long"), 20, 80).up).toBe(0);
  });

  it("counts long and short pieces cut from different sheets apart", () => {
    const out = outOf(slotted(8, [1, 15], [2, 10], false), sheet(24, 45), sheet(16, 40));
    expect(out.first.up).toBe(9);
    expect(out.second?.up).toBe(8);
    expect(partitionWorking(out.partition, 1000)).toEqual([
      "9 long pieces a sheet (3 rows of 3). 1,000 ÷ 9 = 112 sheets",
      "8 short pieces a sheet (2 rows of 4). 1,000 × 2 = 2,000 pieces, 2,000 ÷ 8 = 250 sheets",
    ]);
  });

  it("keeps a number typed on the item when it can be cut, and refuses one that can't", () => {
    expect(outOf(six, sheet(24, 70, 4)).first.up).toBe(4);
    expect(partitionNumberOut(six, { first: sheet(24, 70, 7), second: null })).toEqual({
      ok: false,
      message: "A 24 × 70 in sheet gives 6 partitions, not 7, by the item's piece list",
    });
  });

  it("refuses pieces that don't fit their sheet", () => {
    const out = partitionNumberOut(six, { first: sheet(7, 12), second: null });
    expect(out).toMatchObject({ ok: false });
  });

  it("keeps the number a quote gave a sheet the list already names", () => {
    const listed = outOf(six, sheet(24, 70, 4)).partition;
    expect(outOf(listed, sheet(24, 70)).first.up).toBe(4);
    // On another sheet it is worked out again.
    expect(outOf(listed, sheet(16, 70)).first.up).toBe(4);
    expect(outOf(listed, sheet(32, 70)).first.up).toBe(8);
  });
});

it("lays whole partitions, not one long piece, on another board a job is issued", () => {
  const layout = {
    blankWidth16ths: 8 * 16,
    blankLength16ths: 15 * 16,
    rotate: false,
    partition: six,
    blanks: 1000,
    sheetWidth16ths: 24 * 16,
    sheetLength16ths: 70 * 16,
    numberUp: 6,
    otherSheets: 0,
  };
  const use = boardUse(layout, 167, { width16ths: 48 * 16, length16ths: 105 * 16 }, false);
  expect(use).toMatchObject({ up: 18, needed: 56, problem: null });
});

describe("the sheets on a partition's docket", () => {
  // `six` is 6 up on its own 24 x 70 sheet; the stock sheet chosen for the job gives 7.
  const on = (up: number): SpecPartition => {
    const own = outOf(six, sheet(24, 70)).partition;
    return { ...own, sheets: own.sheets.map((s) => ({ ...s, up, stock: true })) };
  };
  const rest = { sheets: 50, sheetDeckle16ths: 24 * 16, sheetChop16ths: 70 * 16, numberUp: 6 };

  it("counts the stock sheets chosen and its own board for the rest, as the Board box does", () => {
    const docket = partitionDocket(on(7), 1000, { source: "stock", sheetsRequired: 100, rest });
    expect(docket.sheets.map((s) => [s.label, s.up, s.sheets])).toEqual([
      ["Whole partitions sheet", 7, 100],
      ["Its own board", 6, 50],
    ]);
    expect(docket.working).toEqual([
      "7 partitions a sheet. 100 sheets make 700 of 1,000. The other 300 ÷ 6 = 50 sheets of its own board",
    ]);
  });

  it("counts the sheets chosen when they are more, or a few fewer, than the quantity takes", () => {
    for (const sheetsRequired of [150, 140]) {
      const docket = partitionDocket(on(7), 1000, { source: "stock", sheetsRequired });
      expect(docket.sheets.map((s) => s.sheets)).toEqual([sheetsRequired]);
      expect(docket.working[0]).toContain(`${sheetsRequired} sheets make`);
    }
  });

  it("works the count out for board ordered for the job, and for exactly enough stock sheets", () => {
    const own = outOf(six, sheet(24, 70)).partition;
    expect(partitionDocket(own, 1000, { source: "mill", sheetsRequired: 167 })).toMatchObject({
      sheets: [{ sheets: 167 }],
      working: partitionWorking(own, 1000),
    });
    const enough = partitionDocket(on(7), 1000, { source: "stock", sheetsRequired: 143 });
    expect(enough.working).toEqual(["7 partitions a sheet. 1,000 ÷ 7 = 143 sheets"]);
  });
});
