import type { JobSheet } from "@rl-one/domain";
import { givenMm, inchText, toMm } from "@/lib/units";

/**
 * A partition's two kinds of piece: long pieces run the length (L × H) and are slotted from
 * the top where the short pieces cross; short pieces run the width (W × H) and are slotted
 * from the bottom, so the two slide together. Cells are equal, so the slots are evenly
 * spaced: a partition `along × across` cells has `across − 1` long pieces with `along − 1`
 * slots, and `along − 1` short pieces with `across − 1` slots.
 */
export interface PartitionPiece {
  readonly kind: "long" | "short";
  /** Pieces per partition. */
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

/** The space between a piece's slots, whole millimetres. */
export const spaceMm = (piece: PartitionPiece) =>
  Math.round(piece.lengthMm / piece.spaces16ths.length);

/**
 * About how wide a space's inches and millimetres are in the drawings' small type. One with less
 * room than that shows its inches alone; the millimetres are among the facts below.
 */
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
  const out: Array<number> = [];
  let at = 0;
  for (let i = 1; i <= n; i++) {
    const next = Math.round((size * i) / n);
    out.push(next - at);
    at = next;
  }
  return out;
};

const in16ths = (inches: number) => Math.round(inches * 16);

/** The long and short pieces on the item's own list, null when it lacks either or its slots. */
const piecesOnFile = (sheet: JobSheet): PartitionPieces | null => {
  const long = sheet.partition?.pieces.find((p) => p.key === "long");
  const short = sheet.partition?.pieces.find((p) => p.key === "short");
  if (!long || !short || long.slots < 1 || short.slots < 1) return null;
  const piece = (p: typeof long, kind: "long" | "short"): PartitionPiece => ({
    kind,
    count: p.perUnit,
    length16ths: in16ths(p.lengthIn),
    height16ths: in16ths(p.heightIn),
    lengthMm: givenMm(p.lengthIn),
    heightMm: givenMm(p.heightIn),
    spaces16ths: equalSpaces(in16ths(p.lengthIn), p.slots + 1),
    slotFrom: kind === "long" ? "top" : "bottom",
  });
  return {
    cellsAlong: long.slots + 1,
    cellsAcross: short.slots + 1,
    long: piece(long, "long"),
    short: piece(short, "short"),
  };
};

/**
 * The pieces on the item, or, for one that keeps none, worked out from the partition's inside
 * size (L × W × H) and the cells its style or description names. Null without a height or a cell
 * count.
 */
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
    long: {
      kind: "long",
      count: across - 1,
      length16ths: L,
      height16ths: H,
      lengthMm: toMm(L),
      heightMm: toMm(H),
      spaces16ths: equalSpaces(L, along),
      slotFrom: "top",
    },
    short: {
      kind: "short",
      count: along - 1,
      length16ths: W,
      height16ths: H,
      lengthMm: toMm(W),
      heightMm: toMm(H),
      spaces16ths: equalSpaces(W, across),
      slotFrom: "bottom",
    },
  };
};
