import type { SpecPartition } from "./PartitionPieces.ts";
import type { SpecDesignPatch } from "./Spec.ts";

/**
 * A partition's pieces typed on its item page, for one brought over from the old system with a
 * name and a stand-in size only (docs/departures.md, "An item with no blank or no pieces says
 * so"). It saves what a won partition quote writes on its item: the whole partition's size, the
 * long piece as the blank, and the piece list with the whole partitions a sheet gives. Pieces cut
 * from sheets of their own are quoted instead.
 */
export interface PartitionEntry {
  readonly cellsAlong: number;
  readonly cellsAcross: number;
  /** The whole partition, sixteenths of an inch. */
  readonly length16ths: number;
  readonly width16ths: number;
  readonly height16ths: number;
  readonly long: PartitionEntryPiece;
  readonly short: PartitionEntryPiece;
  readonly method: SpecPartition["method"];
  /** The board sheet, sixteenths, and the whole partitions one gives. */
  readonly sheetWidth16ths: number;
  readonly sheetLength16ths: number;
  readonly partitionsPerSheet: number;
  /** The sheet is a stock board's, not one ordered to size. */
  readonly stock: boolean;
}

export interface PartitionEntryPiece {
  readonly perPartition: number;
  readonly slots: number;
}

/**
 * The pieces a grid of cells takes with no air cells: one long piece between each two rows of
 * cells, slotted where every short piece crosses it, and the other way about.
 */
export const partitionPiecesFor = (
  cellsAlong: number,
  cellsAcross: number,
): { readonly long: PartitionEntryPiece; readonly short: PartitionEntryPiece } => ({
  long: { perPartition: Math.max(0, cellsAcross - 1), slots: Math.max(0, cellsAlong - 1) },
  short: { perPartition: Math.max(0, cellsAlong - 1), slots: Math.max(0, cellsAcross - 1) },
});

/** `up` as across × along that the long piece fits the sheet in; 1 × `up` when none does. */
const splitOf = (e: PartitionEntry) => {
  for (let across = 1; across <= e.partitionsPerSheet; across++) {
    const along = e.partitionsPerSheet / across;
    if (
      Number.isInteger(along) &&
      across * e.height16ths <= e.sheetWidth16ths &&
      along * e.length16ths <= e.sheetLength16ths
    ) {
      return { across, along };
    }
  }
  return { across: 1, along: e.partitionsPerSheet };
};

/** What saving the entry changes on the item. */
export const partitionEntryDesign = (e: PartitionEntry) => {
  const { across, along } = splitOf(e);
  const partitionPieces: SpecPartition = {
    cells: `${e.cellsAlong * e.cellsAcross} cell - ${e.cellsAcross} x ${e.cellsAlong}`,
    method: e.method,
    together: true,
    dieTrimIn: 0,
    pieces: [
      {
        key: "long",
        label: "Long pieces",
        perUnit: e.long.perPartition,
        heightIn: e.height16ths / 16,
        lengthIn: e.length16ths / 16,
        slots: e.long.slots,
      },
      {
        key: "short",
        label: "Short pieces",
        perUnit: e.short.perPartition,
        heightIn: e.height16ths / 16,
        lengthIn: e.width16ths / 16,
        slots: e.short.slots,
      },
    ],
    sheets: [
      {
        key: "set",
        label: "Whole partitions",
        widthIn: e.sheetWidth16ths / 16,
        lengthIn: e.sheetLength16ths / 16,
        up: e.partitionsPerSheet,
        stock: e.stock,
        rollWidthIn: null,
        dieWidthIn: null,
        dieLengthIn: null,
      },
    ],
  };
  return {
    length16ths: e.length16ths,
    width16ths: e.width16ths,
    depth16ths: e.height16ths,
    blankWidth16ths: e.height16ths,
    blankLength16ths: e.length16ths,
    numberOutDeckle: across,
    numberOutChop: along,
    piecesPerUnit: 1,
    sheetDeckle16ths: e.sheetWidth16ths,
    sheetChop16ths: e.sheetLength16ths,
    millScores16ths: [],
    crossScores16ths: [],
    partitionPieces,
  } satisfies SpecDesignPatch;
};
