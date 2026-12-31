import { describe, expect, it } from "vitest";
import { type PartitionEntry, partitionEntryDesign, partitionPiecesFor } from "../src/index.ts";

/** 24 cells, 6 × 4: three long pieces of 5 slots and five short of 3. */
const entry: PartitionEntry = {
  cellsAlong: 6,
  cellsAcross: 4,
  length16ths: 288,
  width16ths: 192,
  height16ths: 96,
  ...partitionPiecesFor(6, 4),
  method: "slotted",
  sheetWidth16ths: 768,
  sheetLength16ths: 640,
  partitionsPerSheet: 4,
  stock: true,
};

describe("a partition's pieces typed on its item", () => {
  it("slots each piece where the others cross it", () => {
    expect(partitionPiecesFor(6, 4)).toEqual({
      long: { perPartition: 3, slots: 5 },
      short: { perPartition: 5, slots: 3 },
    });
  });

  it("saves the long piece as the blank and a number out the sheet has room for", () => {
    const design = partitionEntryDesign(entry);
    expect([design.blankWidth16ths, design.blankLength16ths]).toEqual([96, 288]);
    // 4 down would run off the 40" sheet, so they lie 2 × 2.
    expect([design.numberOutDeckle, design.numberOutChop]).toEqual([2, 2]);
    expect([design.sheetDeckle16ths, design.sheetChop16ths]).toEqual([768, 640]);
    expect(design.partitionPieces.sheets).toMatchObject([
      { key: "set", up: 4, widthIn: 48, lengthIn: 40, stock: true },
    ]);
  });
});
