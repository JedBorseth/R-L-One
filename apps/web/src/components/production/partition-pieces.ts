import type { JobSheet } from "@rl-one/domain";
import { givenMm, inchText, toMm } from "@/lib/units";

/**
 * A partition's two kinds of piece: long pieces run the length (L × H) and are slotted from the
 * top, short pieces the width (W × H) from the bottom, so the two slide together. Cells are equal.
 */
export interface PartitionPiece {
  readonly kind: "long" | "short";
  readonly count: number;
  readonly length16ths: number;
  readonly height16ths: number;
  /** The same in millimetres, as the size was given when it was given in them. */
  readonly lengthMm: number;
  readonly heightMm: number;
  /** The spaces between slots along the piece, sixteenths (one more than the slots). */
  readonly spaces16ths: ReadonlyArray<number>;
  readonly slotFrom: "top" | "bottom";
}

export interface PartitionPieces {
  readonly cellsAlong: number;
  readonly cellsAcross: number;
  readonly long: PartitionPiece;
  readonly short: PartitionPiece;
}

export const spaceMm = (piece: PartitionPiece) =>
  Math.round(piece.lengthMm / piece.spaces16ths.length);

/** About how wide a space's inches and millimetres are in the drawings' small type. */
export const spaceLabelWidth = (size16ths: number, mm: number) =>
  inchText(size16ths).length * 6.6 + 4 + String(mm).length * 6.2;

/** "Partition 4 × 3" (the quote's style) or "(4 × 3 cells)" in a description. */
const cellsOf = (sheet: JobSheet): readonly [number, number] | null => {
  for (const text of [sheet.styleDescription, sheet.description]) {
    const m =
      /partition\s+(\d+)\s*[×x]\s*(\d+)/i.exec(text) ?? /(\d+)\s*[×x]\s*(\d+)\s*cells?/i.exec(text);
    if (m) return [Number(m[1]), Number(m[2])];
  }
  return null;
};

/** `n` equal spaces adding up to `size` sixteenths, to the nearest sixteenth. */
const equalSpaces = (size: number, n: number) => {
  const at = (i: number) => Math.round((size * i) / n);
  return Array.from({ length: n }, (_, i) => at(i + 1) - at(i));
};

const pieceOf = (
  kind: PartitionPiece["kind"],
  count: number,
  cells: number,
  length16ths: number,
  height16ths: number,
  lengthMm = toMm(length16ths),
  heightMm = toMm(height16ths),
): PartitionPiece => ({
  kind,
  count,
  length16ths,
  height16ths,
  lengthMm,
  heightMm,
  spaces16ths: equalSpaces(length16ths, cells),
  slotFrom: kind === "long" ? "top" : "bottom",
});

const in16ths = (inches: number) => Math.round(inches * 16);

const piecesOnFile = (sheet: JobSheet): PartitionPieces | null => {
  const long = sheet.partition?.pieces.find((p) => p.key === "long");
  const short = sheet.partition?.pieces.find((p) => p.key === "short");
  if (!long || !short || long.slots < 1 || short.slots < 1) return null;
  const piece = (kind: PartitionPiece["kind"], p: typeof long) =>
    pieceOf(
      kind,
      p.perUnit,
      p.slots + 1,
      in16ths(p.lengthIn),
      in16ths(p.heightIn),
      givenMm(p.lengthIn),
      givenMm(p.heightIn),
    );
  return {
    cellsAlong: long.slots + 1,
    cellsAcross: short.slots + 1,
    long: piece("long", long),
    short: piece("short", short),
  };
};

/** As on the item, else from its inside size and the cells its style or description names. */
export const partitionPieces = (sheet: JobSheet): PartitionPieces | null => {
  const onFile = piecesOnFile(sheet);
  if (onFile) return onFile;
  const cells = cellsOf(sheet);
  const L = sheet.length16ths;
  const W = sheet.width16ths;
  const H = sheet.depth16ths;
  if (!cells || L <= 0 || W <= 0 || H <= 0) return null;
  const [along, across] = cells;
  if (along < 2 || across < 2) return null;
  return {
    cellsAlong: along,
    cellsAcross: across,
    long: pieceOf("long", across - 1, along, L, H),
    short: pieceOf("short", along - 1, across, W, H),
  };
};
