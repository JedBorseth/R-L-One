import type { SpecPartition } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import { layOutOnSheet } from "@/components/specs/spec-production-sheet";

const inches = (n: number) => n * 16;
/** A made-up 6-cell partition: one long piece 8 × 15 and two short ones 8 × 10. */
const partition: SpecPartition = {
  cells: "6 cell - 2 x 3",
  method: "slotted",
  together: true,
  dieTrimIn: 0,
  pieces: [
    { key: "long", label: "Long pieces", perUnit: 1, heightIn: 8, lengthIn: 15, slots: 2 },
    { key: "short", label: "Short pieces", perUnit: 2, heightIn: 8, lengthIn: 10, slots: 1 },
  ],
  sheets: [],
};
/** Laid out as an item whose blank is one long piece. */
const laid = (w: number, l: number, p: SpecPartition | null) =>
  layOutOnSheet(inches(8), inches(15), inches(w), inches(l), true, p);

describe("laying an item out on a sheet", () => {
  it("counts whole partitions, where its blank is one long piece", () => {
    expect(laid(24, 70, null)).toMatchObject({ numberOutDeckle: 3, numberOutChop: 4 });
    expect(laid(24, 70, partition)).toMatchObject({
      numberOutDeckle: 3,
      numberOutChop: 2,
      trimDeckle16ths: 0,
      trimChop16ths: 0,
    });
    expect(laid(7, 70, partition)).toBeNull();
  });

  it("keeps a die's number on a bigger sheet, with the rest as trim", () => {
    const die: SpecPartition = {
      ...partition,
      method: "diecut",
      sheets: [
        {
          key: "set",
          label: "Whole partitions",
          widthIn: 24,
          lengthIn: 40,
          up: 2,
          stock: false,
          rollWidthIn: null,
          dieWidthIn: 23,
          dieLengthIn: 39,
        },
      ],
    };
    expect(laid(48, 80, die)).toMatchObject({
      numberOutDeckle: 1,
      numberOutChop: 2,
      trimDeckle16ths: inches(25),
      trimChop16ths: inches(41),
    });
  });
});
