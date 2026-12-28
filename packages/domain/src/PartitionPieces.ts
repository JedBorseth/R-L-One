import * as Schema from "effect/Schema";

/**
 * A partition item's pieces and how they are cut (Trello card 121, Mike, December 2026):
 * "Every partition stays one item with one price. RL One tracks the length pieces and width
 * pieces underneath. It works out the sheets for each piece from the number of partitions."
 * This replaces the old system's partition kits. A won partition quote writes it on the item
 * (`spec_versions.partition`); the item page and the job sheet show it. The sheets the job
 * buys are the item's own (component 1, and component 2 when the pieces are cut separately),
 * which Board to order and the job sheet already count.
 */

/** Long pieces run the box's length, short pieces its width; a pad is one piece. */
export const PartitionPieceKey = Schema.Literals(["long", "short", "pad"]);
export type PartitionPieceKey = typeof PartitionPieceKey.Type;

export const SpecPartitionPiece = Schema.Struct({
  key: PartitionPieceKey,
  /** "Long pieces". */
  label: Schema.String,
  /** Pieces in one partition. */
  perUnit: Schema.Number,
  /** The piece, inches: as high as the partition, as long as the box's length or width. */
  heightIn: Schema.Number,
  lengthIn: Schema.Number,
  /** Slots cut in it. */
  slots: Schema.Number,
});
export type SpecPartitionPiece = typeof SpecPartitionPiece.Type;

/** A sheet the pieces are cut from. */
export const SpecPartitionSheet = Schema.Struct({
  /** "set" when it carries whole partitions, else the piece's key. */
  key: Schema.String,
  /** "Whole partitions", "Long pieces". */
  label: Schema.String,
  widthIn: Schema.Number,
  lengthIn: Schema.Number,
  /** Partitions a sheet ("set"), else pieces a sheet. */
  up: Schema.Number,
  /** A stock sheet (taken from stock with spoilage), not one ordered to size. */
  stock: Schema.Boolean,
  /** Chipboard cut off the roll: the roll width; null for a sheet. */
  rollWidthIn: Schema.NullOr(Schema.Number),
  /** Die cut: the die's size inside the trim, inches; null when slotted. */
  dieWidthIn: Schema.NullOr(Schema.Number),
  dieLengthIn: Schema.NullOr(Schema.Number),
});
export type SpecPartitionSheet = typeof SpecPartitionSheet.Type;

export const SpecPartitionMethod = Schema.Literals(["slotted", "diecut"]);

export const SpecPartition = Schema.Struct({
  /** The cell type: "12 cell - 3 x 4". */
  cells: Schema.String,
  method: SpecPartitionMethod,
  /** The pieces of a partition cut from one sheet (or die); false = each piece on its own. */
  together: Schema.Boolean,
  /** Die cut: trim round the die on each side, inches; 0 when slotted. */
  dieTrimIn: Schema.Number,
  pieces: Schema.Array(SpecPartitionPiece),
  sheets: Schema.Array(SpecPartitionSheet),
});
export type SpecPartition = typeof SpecPartition.Type;

/** "Slotted, pieces together" / "Die cut, a die for each piece". */
export const partitionCutText = (p: SpecPartition): string =>
  `${p.method === "diecut" ? "Die cut" : "Slotted"}, ${
    p.pieces.length < 2
      ? "one piece"
      : p.together
        ? p.method === "diecut"
          ? "one die of whole partitions"
          : "pieces together on one sheet"
        : p.method === "diecut"
          ? "a die for each piece"
          : "a sheet for each piece"
  }${p.method === "diecut" && p.dieTrimIn > 0 ? `, ${p.dieTrimIn}" trim round the die` : ""}`;

/**
 * Sheets of each of the item's sheets `quantity` partitions take: partitions (or pieces) ÷ up,
 * rounded up, no spoilage. A stock sheet's 5% spoilage is added where stock is taken.
 */
export const partitionSheetsFor = (
  p: SpecPartition,
  quantity: number,
): ReadonlyArray<{ readonly sheet: SpecPartitionSheet; readonly sheets: number }> =>
  p.sheets.map((sheet) => {
    const perUnit =
      sheet.key === "set" ? 1 : (p.pieces.find((x) => x.key === sheet.key)?.perUnit ?? 1);
    const need = quantity * perUnit;
    return {
      sheet,
      sheets: need > 0 && sheet.up > 0 ? Math.ceil(need / sheet.up - 1e-9) : 0,
    };
  });
